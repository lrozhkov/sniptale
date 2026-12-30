import './fake-indexed-db.test-support';
import { IDBFactory, IDBIndex, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  DB_NAME,
  DB_VERSION,
  EXPECTED_STORES,
  IMAGE_WORKSPACES_STORE,
  IMAGE_WORKSPACE_SUMMARIES_STORE,
  MEDIA_LIBRARY_STORE,
  MEDIA_PROJECT_ASSET_SOURCE_INDEX,
  MEDIA_RECORDING_SOURCE_INDEX,
  MEDIA_SOURCE_INDEX_KEY_PATHS,
  RETENTION_CLASS_INDEX,
  REVIEW_WORKSPACE_FORMAT_INDEX,
  RETENTION_CLASS_STORES,
  THUMBNAILS_STORE,
  TRASHED_AT_INDEX,
  TRASHED_AT_STORES,
  PROJECT_ASSETS_STORE,
  AGGREGATE_PRESENTATIONS_STORE,
  VIDEO_PROJECTS_STORE,
  SCENARIO_PROJECTS_STORE,
  SCHEMA_CONTRACTS_STORE,
  STORE_NAME,
  SYNC_CAPTURE_STORE,
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from './core.stores.ts';
import { SUPPORTED_BETA_DATABASE_FIXTURES, type BetaDatabaseFixtureContract } from './fixtures';
import { betaV72Fixture } from './fixtures/beta-v72';
import { betaV73Fixture } from './fixtures/beta-v73';
import { betaV74Fixture } from './fixtures/beta-v74';
import { betaV75Fixture } from './fixtures/beta-v75';
import { betaV76Fixture } from './fixtures/beta-v76';
import { betaV77Fixture } from './fixtures/beta-v77';
import { betaV78Fixture } from './fixtures/beta-v78';
import { betaV79Fixture } from './fixtures/beta-v79';
import { betaV80Fixture } from './fixtures/beta-v80';
import { betaV81Fixture } from './fixtures/beta-v81';
import {
  COLLECTABLE_PROJECT_ORIGINAL,
  DRAFT_EXPIRY_INDEX,
  ROW_REFERENCE_FIELD,
  withRowReferenceMetadata,
} from './row-index-contract';
import { projectRowReferenceKeys } from '../../assets/retention-index-projection';
import { betaV82Fixture } from './fixtures/beta-v82';
import { betaV83Fixture } from './fixtures/beta-v83';
import { betaV85Fixture } from './fixtures/beta-v85';
import { betaV86Fixture } from './fixtures/beta-v86';
import { betaV87Fixture } from './fixtures/beta-v87';
import { betaV89Fixture } from './fixtures/beta-v89';
import { betaV90Fixture } from './fixtures/beta-v90';
import { betaV91Fixture } from './fixtures/beta-v91';
import { betaV92Fixture } from './fixtures/beta-v92';
import { betaV93Fixture } from './fixtures/beta-v93';
import { betaV94Fixture } from './fixtures/beta-v94';
import { betaV95Fixture } from './fixtures/beta-v95';
import { betaV96Fixture } from './fixtures/beta-v96';
import { betaV97Fixture } from './fixtures/beta-v97';
import { betaV98Fixture } from './fixtures/beta-v98';
import { betaV100Fixture } from './fixtures/beta-v100';
import { betaV101Fixture } from './fixtures/beta-v101';
import { fontLibraryMigration } from './font-library-migration';
import { betaV99Fixture } from './fixtures/beta-v99';
import {
  CURRENT_SCHEMA_CONTRACTS,
  DATABASE_MIGRATIONS,
  buildDatabaseMigrationPlan,
} from './schema-contracts.ts';
import { executeDatabaseUpgrade, handleDatabaseUpgrade } from './upgrade/core.ts';
import { MemoryDirectoryHandle } from '../../assets/opfs-store.test-support';
import { createPersistedEditorDocumentFixture } from '../../document-assets/test-support';
import { createEditorDocumentFixture } from '../../../../editor/document/page-session/document.test-support';
import {
  createMediaLibraryEntry,
  createVideoProjectEntryWithMediaClip,
} from '../../projects/index.test-support';

const CURRENT_MEDIA_LIBRARY_VERSION = 73;
const FREEZE_AUDIO_PLACEMENT_ADMISSION_BYTES = 64 * 1024;
const FREEZE_LANE_SETTINGS_ADMISSION_BYTES = 64 * 1024;
const REVIEW_WORKSPACE_FORMAT_6_ADMISSION_BYTES = 64 * 1024;
const INSERT_BATCH_ADMISSION_BYTES = 64 * 1024;
const REVIEW_SEQUENCE_ADMISSION_BYTES = 64 * 1024;
const FOLDERS_ADMISSION_BYTES = 64 * 1024;
const FONT_LIBRARY_ADMISSION_BYTES = 64 * 1024;
const REVIEW_WORKSPACE_FORMAT_7_ADMISSION_BYTES = 64 * 1024;
const SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW = 66 * 1024;
const DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW = 66 * 1024;
const TRASH_INDEX_BYTES_WITH_TWO_SEEDED_ROWS = 68 * 1024;
const IMAGE_CATALOGUE_BYTES_WITH_ZERO_ROWS = 64 * 1024;
const PROJECT_ORIGINAL_BYTES_WITH_SEEDED_ROW =
  65 * 1024 + 3 * JSON.stringify('recording:style-source-rec').length;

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

function createSeededRecords(
  advancedSchemaVersion: 36 | 37 | 38 | 39 | 40 | 41 | 42 | 43 | 44 | 45 | 46 | 47 | 48 | 49
): Readonly<Record<SeededStoreName, readonly Record<string, unknown>[]>> {
  return {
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
          advancedContent: { schemaVersion: advancedSchemaVersion },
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
}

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

async function seedDatabaseVersion(
  version:
    | 72
    | 73
    | 74
    | 75
    | 76
    | 77
    | 78
    | 79
    | 80
    | 81
    | 82
    | 83
    | 85
    | 86
    | 87
    | 88
    | 89
    | 90
    | 91
    | 92
    | 93
    | 94
    | 95
    | 96
    | 97
    | 98
    | 99
    | 100
    | 101,
  domainVersions: Readonly<Record<string, number>>,
  advancedSchemaVersion: 36 | 37 | 38 | 39 | 40 | 41 | 42 | 43 | 44 | 45 | 46 | 47 | 48 | 49
): Promise<void> {
  const db = await openDB(DB_NAME, version, {
    upgrade(database, oldVersion, newVersion, transaction) {
      handleDatabaseUpgrade(database, oldVersion, newVersion, transaction);
      if (database.objectStoreNames.contains('font_library'))
        database.deleteObjectStore('font_library');
      for (const store of ['library_folders', 'library_placements', 'library_folder_state'])
        database.deleteObjectStore(store);
      const media = transaction.objectStore(MEDIA_LIBRARY_STORE);
      if (version < 94 && database.objectStoreNames.contains(IMAGE_WORKSPACE_SUMMARIES_STORE))
        database.deleteObjectStore(IMAGE_WORKSPACE_SUMMARIES_STORE);
      if (version < 93)
        for (const name of TRASHED_AT_STORES)
          transaction.objectStore(name).deleteIndex(TRASHED_AT_INDEX);
      if (version < 88)
        transaction.objectStore(VIDEO_WORKSPACES_STORE).deleteIndex(REVIEW_WORKSPACE_FORMAT_INDEX);
      if (version < 87)
        transaction.objectStore(SCENARIO_PROJECTS_STORE).deleteIndex(RETENTION_CLASS_INDEX);
      if (version < 86)
        for (const name of RETENTION_CLASS_STORES)
          transaction.objectStore(name).deleteIndex(RETENTION_CLASS_INDEX);
      if (version < 83) media.deleteIndex(DRAFT_EXPIRY_INDEX);
      if (version < 82)
        for (const name of Object.keys(MEDIA_SOURCE_INDEX_KEY_PATHS)) media.deleteIndex(name);
      const contracts = transaction.objectStore(SCHEMA_CONTRACTS_STORE);
      void contracts.delete('fontLibrary');
      void contracts.delete('libraryFolders');
      for (const [domainId, schemaVersion] of Object.entries(domainVersions)) {
        void contracts.put({ domainId, schemaVersion });
      }
    },
  });
  try {
    const records = createSeededRecords(advancedSchemaVersion);
    const tx = db.transaction([...SEEDED_STORES], 'readwrite');
    for (const storeName of SEEDED_STORES) {
      const store = tx.objectStore(storeName);
      for (const record of records[storeName]) {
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

interface AdmissionFenceCase {
  sourceVersion:
    | 72
    | 73
    | 74
    | 75
    | 76
    | 77
    | 78
    | 79
    | 80
    | 81
    | 82
    | 83
    | 90
    | 91
    | 92
    | 93
    | 95
    | 96
    | 97
    | 98
    | 99
    | 100
    | 101;
  sourceDomainVersions: Readonly<Record<string, number>>;
  sourceMediaLibraryVersion: number;
  abortedTargetVersion: number;
  abortedMediaLibraryVersion: number | null;
  requiredBytesToCurrent: number;
  advancedSchemaVersion: 36 | 37 | 38 | 39 | 40 | 41 | 42 | 43 | 44 | 45 | 46 | 47 | 48 | 49;
}

async function runAdmissionFenceLifecycle(config: AdmissionFenceCase): Promise<void> {
  await seedDatabaseVersion(
    config.sourceVersion,
    config.sourceDomainVersions,
    config.advancedSchemaVersion
  );
  const before = await readDatabaseSnapshot();
  expect(before.version).toBe(config.sourceVersion);
  expect(before.contracts).toContainEqual({
    domainId: 'mediaLibrary',
    schemaVersion: config.sourceMediaLibraryVersion,
  });

  estimateMock.mockResolvedValueOnce({ quota: 1024, usage: 1024 });
  const blockedAdmission = await loadFreshAdmission();
  await expect(blockedAdmission.inspectDatabaseAdmission()).resolves.toMatchObject({
    availableBytes: 0,
    databaseVersion: config.sourceVersion,
    requiredBytes:
      config.requiredBytesToCurrent +
      (config.sourceVersion < 94 ? IMAGE_CATALOGUE_BYTES_WITH_ZERO_ROWS : 0) +
      (config.sourceVersion < 95 ? PROJECT_ORIGINAL_BYTES_WITH_SEEDED_ROW : 0) +
      (config.sourceVersion < 93 ? TRASH_INDEX_BYTES_WITH_TWO_SEEDED_ROWS : 0) +
      (config.sourceVersion < 90 ? 582 * 1024 : 0) +
      (config.sourceVersion < 96 ? FREEZE_AUDIO_PLACEMENT_ADMISSION_BYTES : 0) +
      (config.sourceVersion < 97 ? FREEZE_LANE_SETTINGS_ADMISSION_BYTES : 0) +
      (config.sourceVersion < 98 ? REVIEW_WORKSPACE_FORMAT_6_ADMISSION_BYTES : 0) +
      (config.sourceVersion < 99 ? REVIEW_WORKSPACE_FORMAT_7_ADMISSION_BYTES : 0) +
      (config.sourceVersion < 100 ? INSERT_BATCH_ADMISSION_BYTES : 0) +
      (config.sourceVersion < 101 ? REVIEW_SEQUENCE_ADMISSION_BYTES : 0) +
      FONT_LIBRARY_ADMISSION_BYTES +
      FOLDERS_ADMISSION_BYTES,
    status: 'insufficient-space',
    targetDatabaseVersion: DB_VERSION,
  });

  estimateMock.mockResolvedValueOnce({ quota: 1024, usage: 1024 });
  const blockedCore = await loadFreshCore();
  await expect(blockedCore.initDB()).rejects.toMatchObject({
    admission: {
      databaseVersion: config.sourceVersion,
      status: 'insufficient-space',
      targetDatabaseVersion: DB_VERSION,
    },
  });
  const afterQuotaBlock = await readDatabaseSnapshot();
  expect(afterQuotaBlock.version).toBe(config.sourceVersion);
  expect(afterQuotaBlock.contracts).toContainEqual({
    domainId: 'mediaLibrary',
    schemaVersion: config.sourceMediaLibraryVersion,
  });
  expect(afterQuotaBlock.serialized).toBe(before.serialized);

  const migration = DATABASE_MIGRATIONS.find(
    (step) => step.fromDatabaseVersion === config.sourceVersion
  )!;
  const failingMigration = {
    ...migration,
    validate() {
      throw new Error(`Simulated DB ${config.abortedTargetVersion} upgrade interruption.`);
    },
  };
  await expect(
    openDB(DB_NAME, config.abortedTargetVersion, {
      upgrade(database, oldVersion, newVersion, transaction) {
        executeDatabaseUpgrade(database, oldVersion, newVersion, transaction, [failingMigration]);
      },
    })
  ).rejects.toThrow();

  const afterAbort = await readDatabaseSnapshot();
  expect(afterAbort.version).toBe(config.sourceVersion);
  expect(afterAbort.contracts).toContainEqual({
    domainId: 'mediaLibrary',
    schemaVersion: config.sourceMediaLibraryVersion,
  });
  expect(afterAbort.contracts).not.toContainEqual(
    config.abortedMediaLibraryVersion === null
      ? { domainId: 'fontLibrary', schemaVersion: 1 }
      : {
          domainId: 'mediaLibrary',
          schemaVersion: config.abortedMediaLibraryVersion,
        }
  );
  expect(afterAbort.serialized).toBe(before.serialized);

  const readyCore = await loadFreshCore();
  const [firstOpen, secondOpen] = await Promise.all([readyCore.initDB(), readyCore.initDB()]);
  openedDatabases.add(firstOpen);
  expect(firstOpen).toBe(secondOpen);
  expect(firstOpen.version).toBe(DB_VERSION);

  const afterRetry = await readDatabaseSnapshot();
  expect(afterRetry.version).toBe(DB_VERSION);
  expect(afterRetry.storeNames).toEqual([...EXPECTED_STORES].sort());
  expect(afterRetry.contracts).toEqual(expect.arrayContaining([...CURRENT_SCHEMA_CONTRACTS]));
  expect(afterRetry.contracts).toHaveLength(CURRENT_SCHEMA_CONTRACTS.length);
  expect(afterRetry.contracts).toContainEqual({
    domainId: 'mediaLibrary',
    schemaVersion: CURRENT_MEDIA_LIBRARY_VERSION,
  });
  expect(afterRetry.serialized).toBe(before.serialized);
  expect(afterRetry.stores).toEqual(before.stores);

  const readyAdmission = await loadFreshAdmission();
  await expect(readyAdmission.inspectDatabaseAdmission()).resolves.toEqual({
    databaseVersion: DB_VERSION,
    status: 'ready',
  });
}

async function expectOlderReaderRefusesDatabase(
  readerVersion:
    | 72
    | 73
    | 74
    | 75
    | 76
    | 77
    | 78
    | 79
    | 80
    | 81
    | 82
    | 83
    | 88
    | 89
    | 90
    | 91
    | 92
    | 93
    | 95
    | 96
    | 97
    | 98
    | 99
    | 100
    | 101,
  actualVersion: number,
  expectedMediaLibraryVersion: number,
  beforeSerialized: string
): Promise<void> {
  vi.resetModules();
  vi.doMock('./core.stores.ts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./core.stores.ts')>()),
    DB_VERSION: readerVersion,
  }));
  try {
    const legacyAdmission = await import('./admission');
    const legacyCore = await import('./core');

    await expect(legacyAdmission.inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: actualVersion,
      reason: 'future-version',
      status: 'unsupported-version',
      targetDatabaseVersion: readerVersion,
    });
    await expect(legacyCore.initDB()).rejects.toMatchObject({
      admission: {
        databaseVersion: actualVersion,
        reason: 'future-version',
        status: 'unsupported-version',
        targetDatabaseVersion: readerVersion,
      },
    });
    expect(buildDatabaseMigrationPlan(actualVersion, readerVersion)).toBeNull();

    const afterLegacyRefusal = await readDatabaseSnapshot();
    expect(afterLegacyRefusal.version).toBe(actualVersion);
    expect(afterLegacyRefusal.contracts).toContainEqual({
      domainId: 'mediaLibrary',
      schemaVersion: expectedMediaLibraryVersion,
    });
    expect(afterLegacyRefusal.serialized).toBe(beforeSerialized);
  } finally {
    vi.doUnmock('./core.stores.ts');
  }
}

function expectContractOnlyFixtureMetadata(
  sourceFixture: BetaDatabaseFixtureContract,
  targetFixture: BetaDatabaseFixtureContract,
  fromMediaLibrary: number,
  toMediaLibrary: number
): void {
  expect(targetFixture.databaseVersion).toBe(sourceFixture.databaseVersion + 1);
  expect(targetFixture.stores).toEqual(sourceFixture.stores);
  expect(targetFixture.indexes).toEqual(sourceFixture.indexes);
  expect(targetFixture.records).toEqual(sourceFixture.records);
  expect(targetFixture.opfsObjects).toEqual(sourceFixture.opfsObjects);
  expect(targetFixture.domainVersions).toEqual({
    ...sourceFixture.domainVersions,
    mediaLibrary: toMediaLibrary,
  });
  expect(
    DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === sourceFixture.databaseVersion)
  ).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    fromDatabaseVersion: sourceFixture.databaseVersion,
    toDatabaseVersion: targetFixture.databaseVersion,
    stores: [VIDEO_WORKSPACES_STORE, VIDEO_WORKSPACE_HISTORY_STORE, VIDEO_WORKSPACE_DRAFTS_STORE],
    domainVersions: [{ domainId: 'mediaLibrary', from: fromMediaLibrary, to: toMediaLibrary }],
  });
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
  it('retains DB 72 across quota block and aborted 73 upgrade then upgrades', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 72,
      sourceDomainVersions: betaV72Fixture.domainVersions,
      sourceMediaLibraryVersion: 46,
      abortedTargetVersion: 73,
      abortedMediaLibraryVersion: 47,
      requiredBytesToCurrent:
        9 * 64 * 1024 +
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW +
        DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 36,
    });
  });

  it('refuses DB 73 and current DB from a prior DB 72 reader', async () => {
    await seedDatabaseVersion(73, betaV73Fixture.domainVersions, 37);
    const before = await readDatabaseSnapshot();

    await expectOlderReaderRefusesDatabase(72, 73, 47, before.serialized);

    const currentCore = await loadFreshCore();
    const upgraded = await currentCore.initDB();
    openedDatabases.add(upgraded);
    upgraded.close();
    openedDatabases.delete(upgraded);

    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v73 fixture metadata to additive mediaLibrary 47', () => {
    expectContractOnlyFixtureMetadata(betaV72Fixture, betaV73Fixture, 46, 47);
  });
});

describe('focus keyframe DB 73 to 74 admission fence', () => {
  it('retains DB 73 across quota block and aborted 74 upgrade then upgrades', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 73,
      sourceDomainVersions: betaV73Fixture.domainVersions,
      sourceMediaLibraryVersion: 47,
      abortedTargetVersion: 74,
      abortedMediaLibraryVersion: 48,
      requiredBytesToCurrent:
        8 * 64 * 1024 +
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW +
        DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 37,
    });
  });

  it('refuses DB 74 and current DB from prior DB 73 and DB 72 readers', async () => {
    await seedDatabaseVersion(74, betaV74Fixture.domainVersions, 38);
    const before = await readDatabaseSnapshot();

    await expectOlderReaderRefusesDatabase(73, 74, 48, before.serialized);
    await expectOlderReaderRefusesDatabase(72, 74, 48, before.serialized);

    const currentCore = await loadFreshCore();
    const upgraded = await currentCore.initDB();
    openedDatabases.add(upgraded);
    upgraded.close();
    openedDatabases.delete(upgraded);

    await expectOlderReaderRefusesDatabase(
      73,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v74 fixture metadata to additive mediaLibrary 48', () => {
    expectContractOnlyFixtureMetadata(betaV73Fixture, betaV74Fixture, 47, 48);
  });
});

describe('gallery style inheritance and transition DB 74 to 75 admission fence', () => {
  it('retains DB 74 across quota block and aborted 75 upgrade then upgrades', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 74,
      sourceDomainVersions: betaV74Fixture.domainVersions,
      sourceMediaLibraryVersion: 48,
      abortedTargetVersion: 75,
      abortedMediaLibraryVersion: 49,
      requiredBytesToCurrent:
        7 * 64 * 1024 +
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW +
        DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 38,
    });
  });

  it('refuses DB 75 and current DB from prior DB 74, DB 73 and DB 72 readers', async () => {
    await seedDatabaseVersion(75, betaV75Fixture.domainVersions, 39);
    const before = await readDatabaseSnapshot();

    await expectOlderReaderRefusesDatabase(74, 75, 49, before.serialized);
    await expectOlderReaderRefusesDatabase(73, 75, 49, before.serialized);
    await expectOlderReaderRefusesDatabase(72, 75, 49, before.serialized);

    const currentCore = await loadFreshCore();
    const upgraded = await currentCore.initDB();
    openedDatabases.add(upgraded);
    upgraded.close();
    openedDatabases.delete(upgraded);

    await expectOlderReaderRefusesDatabase(
      74,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      73,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v75 fixture metadata to additive mediaLibrary 49', () => {
    expectContractOnlyFixtureMetadata(betaV74Fixture, betaV75Fixture, 48, 49);
  });
});

describe('Gallery 3D composition DB 75 to 76 admission fence', () => {
  it('retains DB 75 across quota block and aborted 76 upgrade then upgrades', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 75,
      sourceDomainVersions: betaV75Fixture.domainVersions,
      sourceMediaLibraryVersion: 49,
      abortedTargetVersion: 76,
      abortedMediaLibraryVersion: 50,
      requiredBytesToCurrent:
        6 * 64 * 1024 +
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW +
        DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 39,
    });
  });

  it('refuses DB 76 and current DB from prior DB 75, DB 74, DB 73 and DB 72 readers', async () => {
    await seedDatabaseVersion(76, betaV76Fixture.domainVersions, 40);
    const before = await readDatabaseSnapshot();

    await expectOlderReaderRefusesDatabase(75, 76, 50, before.serialized);
    await expectOlderReaderRefusesDatabase(74, 76, 50, before.serialized);
    await expectOlderReaderRefusesDatabase(73, 76, 50, before.serialized);
    await expectOlderReaderRefusesDatabase(72, 76, 50, before.serialized);

    const currentCore = await loadFreshCore();
    const upgraded = await currentCore.initDB();
    openedDatabases.add(upgraded);
    upgraded.close();
    openedDatabases.delete(upgraded);

    await expectOlderReaderRefusesDatabase(
      75,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      74,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      73,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v76 fixture metadata to additive mediaLibrary 50', () => {
    expectContractOnlyFixtureMetadata(betaV75Fixture, betaV76Fixture, 49, 50);
  });
});

describe('Gallery zoom key motion blur DB 76 to 77 admission fence', () => {
  it('retains DB 76 across quota block and aborted 77 upgrade then upgrades', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 76,
      sourceDomainVersions: betaV76Fixture.domainVersions,
      sourceMediaLibraryVersion: 50,
      abortedTargetVersion: 77,
      abortedMediaLibraryVersion: 51,
      requiredBytesToCurrent:
        5 * 64 * 1024 +
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW +
        DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 40,
    });
  });

  it('refuses DB 77 and current DB from prior DB 76, DB 75, DB 74, DB 73 and DB 72 readers', async () => {
    await seedDatabaseVersion(77, betaV77Fixture.domainVersions, 41);
    const before = await readDatabaseSnapshot();

    await expectOlderReaderRefusesDatabase(76, 77, 51, before.serialized);
    await expectOlderReaderRefusesDatabase(75, 77, 51, before.serialized);
    await expectOlderReaderRefusesDatabase(74, 77, 51, before.serialized);
    await expectOlderReaderRefusesDatabase(73, 77, 51, before.serialized);
    await expectOlderReaderRefusesDatabase(72, 77, 51, before.serialized);

    const currentCore = await loadFreshCore();
    const upgraded = await currentCore.initDB();
    openedDatabases.add(upgraded);
    upgraded.close();
    openedDatabases.delete(upgraded);

    await expectOlderReaderRefusesDatabase(
      76,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      75,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      74,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      73,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v77 fixture metadata to additive mediaLibrary 51', () => {
    expectContractOnlyFixtureMetadata(betaV76Fixture, betaV77Fixture, 50, 51);
  });
});

describe('Gallery cursor appearance DB 77 to 78 admission fence', () => {
  it('retains DB 77 across quota block and aborted 78 upgrade then upgrades', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 77,
      sourceDomainVersions: betaV77Fixture.domainVersions,
      sourceMediaLibraryVersion: 51,
      abortedTargetVersion: 78,
      abortedMediaLibraryVersion: 52,
      requiredBytesToCurrent:
        4 * 64 * 1024 +
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW +
        DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 41,
    });
  });

  it('refuses DB 78 and current DB from prior DB 77, DB 76, DB 75, DB 74, DB 73 and DB 72 readers', async () => {
    await seedDatabaseVersion(78, betaV78Fixture.domainVersions, 42);
    const before = await readDatabaseSnapshot();

    await expectOlderReaderRefusesDatabase(77, 78, 52, before.serialized);
    await expectOlderReaderRefusesDatabase(76, 78, 52, before.serialized);
    await expectOlderReaderRefusesDatabase(75, 78, 52, before.serialized);
    await expectOlderReaderRefusesDatabase(74, 78, 52, before.serialized);
    await expectOlderReaderRefusesDatabase(73, 78, 52, before.serialized);
    await expectOlderReaderRefusesDatabase(72, 78, 52, before.serialized);

    const currentCore = await loadFreshCore();
    const upgraded = await currentCore.initDB();
    openedDatabases.add(upgraded);
    upgraded.close();
    openedDatabases.delete(upgraded);

    await expectOlderReaderRefusesDatabase(
      77,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      76,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      75,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      74,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      73,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v78 fixture metadata to additive mediaLibrary 52', () => {
    expectContractOnlyFixtureMetadata(betaV77Fixture, betaV78Fixture, 51, 52);
  });
});

describe('Gallery annotation text anchor DB 78 to 79 admission fence', () => {
  it('retains DB 78 across quota refusal and aborted upgrade, then fences earlier readers', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 78,
      sourceDomainVersions: betaV78Fixture.domainVersions,
      sourceMediaLibraryVersion: 52,
      abortedTargetVersion: 79,
      abortedMediaLibraryVersion: 53,
      requiredBytesToCurrent:
        3 * 64 * 1024 +
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW +
        DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 42,
    });
    const before = await readDatabaseSnapshot();
    expect(before.version).toBe(DB_VERSION);
    await expectOlderReaderRefusesDatabase(
      78,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      77,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      76,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      75,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      74,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      73,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v79 fixture metadata to additive mediaLibrary 53', () => {
    expectContractOnlyFixtureMetadata(betaV78Fixture, betaV79Fixture, 52, 53);
  });
});

describe('Gallery audio anchor DB 79 to 80 admission fence', () => {
  it('retains DB 79 across quota refusal and aborted upgrade, then fences earlier readers', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 79,
      sourceDomainVersions: betaV79Fixture.domainVersions,
      sourceMediaLibraryVersion: 53,
      abortedTargetVersion: 80,
      abortedMediaLibraryVersion: 54,
      requiredBytesToCurrent:
        2 * 64 * 1024 +
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW +
        DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 43,
    });
    const before = await readDatabaseSnapshot();
    expect(before.version).toBe(DB_VERSION);
    await expectOlderReaderRefusesDatabase(
      79,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      78,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      77,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      76,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      75,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      74,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      73,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v80 fixture metadata to additive mediaLibrary 54', () => {
    expectContractOnlyFixtureMetadata(betaV79Fixture, betaV80Fixture, 53, 54);
  });
});

describe('Gallery interaction anchor DB 80 to 81 admission fence', () => {
  it('admits a missing database with the current media library contract and source indexes', async () => {
    const freshAdmission = await loadFreshAdmission();
    await expect(freshAdmission.inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: DB_VERSION,
      status: 'ready',
    });

    const freshCore = await loadFreshCore();
    const db = await freshCore.initDB();
    openedDatabases.add(db);
    expect(db.version).toBe(DB_VERSION);

    const snapshot = await readDatabaseSnapshot();
    expect(snapshot.version).toBe(DB_VERSION);
    expect(snapshot.storeNames).toEqual([...EXPECTED_STORES].sort());
    expect(snapshot.contracts).toEqual(expect.arrayContaining([...CURRENT_SCHEMA_CONTRACTS]));
    expect(snapshot.contracts).toHaveLength(CURRENT_SCHEMA_CONTRACTS.length);
    expect(snapshot.contracts).toContainEqual({
      domainId: 'mediaLibrary',
      schemaVersion: CURRENT_MEDIA_LIBRARY_VERSION,
    });
    expect([...db.transaction(MEDIA_LIBRARY_STORE).store.indexNames]).toEqual(
      expect.arrayContaining(Object.keys(MEDIA_SOURCE_INDEX_KEY_PATHS))
    );
    for (const storeName of TRASHED_AT_STORES) {
      expect(db.transaction(storeName).store.indexNames.contains(TRASHED_AT_INDEX)).toBe(true);
    }
  });

  it('refuses a DB 80 database missing the mediaLibrary schema contract before mutation', async () => {
    await seedDatabaseVersion(80, betaV80Fixture.domainVersions, 44);
    const db = await openDB(DB_NAME);
    try {
      await db.delete(SCHEMA_CONTRACTS_STORE, 'mediaLibrary');
    } finally {
      db.close();
    }
    const before = await readDatabaseSnapshot();

    const corruptAdmission = await loadFreshAdmission();
    await expect(corruptAdmission.inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: 80,
      reason: 'domain-contracts',
      status: 'corrupt',
    });

    const corruptCore = await loadFreshCore();
    await expect(corruptCore.initDB()).rejects.toMatchObject({
      admission: {
        databaseVersion: 80,
        reason: 'domain-contracts',
        status: 'corrupt',
      },
    });

    const after = await readDatabaseSnapshot();
    expect(after.version).toBe(80);
    expect(after.serialized).toBe(before.serialized);
  });

  it('retains DB 80 across quota refusal and aborted upgrade, then fences earlier readers', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 80,
      sourceDomainVersions: betaV80Fixture.domainVersions,
      sourceMediaLibraryVersion: 54,
      abortedTargetVersion: 81,
      abortedMediaLibraryVersion: 55,
      requiredBytesToCurrent:
        64 * 1024 + SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW + DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 44,
    });
    const before = await readDatabaseSnapshot();
    expect(before.version).toBe(DB_VERSION);
    await expectOlderReaderRefusesDatabase(
      80,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      79,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      78,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      77,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      76,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      75,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      74,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      73,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
    await expectOlderReaderRefusesDatabase(
      72,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      before.serialized
    );
  });

  it('pins beta v81 fixture metadata to additive mediaLibrary 55', () => {
    const betaV81Fixture = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      (fixture) => fixture.databaseVersion === 81
    );
    expect(betaV81Fixture).toBeDefined();
    if (!betaV81Fixture) return;
    expectContractOnlyFixtureMetadata(betaV80Fixture, betaV81Fixture, 54, 55);
  });
});

it('admits version 83 storage across the video reference rebuild and refuses the previous writer', async () => {
  await runAdmissionFenceLifecycle({
    sourceVersion: 83,
    sourceDomainVersions: betaV83Fixture.domainVersions,
    sourceMediaLibraryVersion: 57,
    abortedTargetVersion: 84,
    abortedMediaLibraryVersion: 58,
    requiredBytesToCurrent: 0,
    advancedSchemaVersion: 44,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    83,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

it('preserves the version 85 rows if retention index creation fails after two stores', async () => {
  await seedDatabaseVersion(85, betaV85Fixture.domainVersions, 44);
  const before = await readDatabaseSnapshot();
  const nativeCreateIndex = IDBObjectStore.prototype.createIndex;
  const started: string[] = [];
  const interruption = vi
    .spyOn(IDBObjectStore.prototype, 'createIndex')
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['createIndex']>
    ) {
      if (args[0] === RETENTION_CLASS_INDEX) {
        started.push(this.name);
        if (this.name === STORE_NAME)
          throw new DOMException('Index space unavailable', 'QuotaExceededError');
      }
      return nativeCreateIndex.apply(this, args);
    });
  try {
    await expect(openDB(DB_NAME, DB_VERSION, { upgrade: handleDatabaseUpgrade })).rejects.toThrow();
  } finally {
    interruption.mockRestore();
  }
  expect(started).toEqual([...RETENTION_CLASS_STORES]);
  expect(await readDatabaseSnapshot()).toEqual(before);
  const legacy = await openDB(DB_NAME);
  try {
    const tx = legacy.transaction([...RETENTION_CLASS_STORES]);
    for (const name of RETENTION_CLASS_STORES)
      expect(tx.objectStore(name).indexNames.contains(RETENTION_CLASS_INDEX)).toBe(false);
    await tx.done;
  } finally {
    legacy.close();
  }
  const core = await loadFreshCore();
  const ready = await core.initDB();
  openedDatabases.add(ready);
  const tx = ready.transaction([...RETENTION_CLASS_STORES]);
  for (const name of RETENTION_CLASS_STORES)
    expect(tx.objectStore(name).indexNames.contains(RETENTION_CLASS_INDEX)).toBe(true);
  await tx.done;
  expect((await readDatabaseSnapshot()).serialized).toBe(before.serialized);
});

it('preserves version 86 Scenario heads when index creation is refused and retries admission', async () => {
  await seedDatabaseVersion(86, betaV86Fixture.domainVersions, 44);
  const legacy = await openDB(DB_NAME, 86);
  const head = { id: 'historical-scenario', lifecycle: { storageClass: 'temporary' } };
  await legacy.put(SCENARIO_PROJECTS_STORE, head);
  legacy.close();
  const before = await readDatabaseSnapshot();
  const createIndex = IDBObjectStore.prototype.createIndex;
  const interruption = vi
    .spyOn(IDBObjectStore.prototype, 'createIndex')
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['createIndex']>
    ) {
      const result = createIndex.apply(this, args);
      if (this.name === SCENARIO_PROJECTS_STORE && args[0] === RETENTION_CLASS_INDEX)
        throw new DOMException('Index space unavailable', 'QuotaExceededError');
      return result;
    });
  try {
    await expect(openDB(DB_NAME, DB_VERSION, { upgrade: handleDatabaseUpgrade })).rejects.toThrow();
  } finally {
    interruption.mockRestore();
  }
  expect(await readDatabaseSnapshot()).toEqual(before);
  const refused = await openDB(DB_NAME, 86);
  try {
    const tx = refused.transaction(SCENARIO_PROJECTS_STORE);
    expect(tx.store.indexNames.contains(RETENTION_CLASS_INDEX)).toBe(false);
    expect(await tx.store.get(head.id)).toEqual(head);
    await tx.done;
  } finally {
    refused.close();
  }
  const core = await loadFreshCore();
  const ready = await core.initDB();
  openedDatabases.add(ready);
  expect(
    await ready.getFromIndex(SCENARIO_PROJECTS_STORE, RETENTION_CLASS_INDEX, ['temporary', head.id])
  ).toEqual(head);
  expect((await readDatabaseSnapshot()).serialized).toBe(before.serialized);
});

it('preserves Quick Edit heads and history when the version 88 index is refused', async () => {
  await seedDatabaseVersion(87, betaV87Fixture.domainVersions, 44);
  const before = await readDatabaseSnapshot();
  const createIndex = IDBObjectStore.prototype.createIndex;
  const core = await loadFreshCore();
  let refused = 0;
  const interruption = vi
    .spyOn(IDBObjectStore.prototype, 'createIndex')
    .mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['createIndex']>
    ) {
      const index = createIndex.apply(this, args);
      if (this.name === VIDEO_WORKSPACES_STORE && args[0] === REVIEW_WORKSPACE_FORMAT_INDEX) {
        refused++;
        throw new DOMException('Index space unavailable', 'QuotaExceededError');
      }
      return index;
    });
  try {
    await expect(core.initDB()).rejects.toThrow();
  } finally {
    interruption.mockRestore();
  }
  expect(refused).toBe(1);
  expect(await readDatabaseSnapshot()).toEqual(before);
  const ready = await core.initDB();
  openedDatabases.add(ready);
  const reader = ready.transaction(VIDEO_WORKSPACES_STORE);
  expect(reader.store.indexNames.contains(REVIEW_WORKSPACE_FORMAT_INDEX)).toBe(true);
  const heads = await reader.store.getAll();
  expect(await reader.store.index(REVIEW_WORKSPACE_FORMAT_INDEX).getAllKeys()).toHaveLength(
    heads.length
  );
  await reader.done;
  expect(heads.length).toBeGreaterThan(0);
  expect((await readDatabaseSnapshot()).serialized).toBe(before.serialized);
});

describe('Indexed media source admission', () => {
  it('runs explicit all-drafts cleanup on the indexed database with automatic expiry disabled', async () => {
    const root = new MemoryDirectoryHandle();
    vi.stubGlobal('navigator', {
      storage: { ...navigator.storage, getDirectory: async () => root },
    });
    const core = await loadFreshCore();
    const db = await core.initDB();
    openedDatabases.add(db);
    const { cleanupDrafts } = await import('../../library-lifecycle/cleanup');
    const { DEFAULT_LOCAL_STORAGE_POLICY } = await import('../../library-lifecycle/policy');
    const lifecycle = { storageClass: 'temporary' as const, updatedAt: 70, savedAt: null };
    const base = createMediaLibraryEntry({
      id: 'ordinary',
      lifecycle,
      source: { kind: 'screenshot' },
    });
    const recording = createMediaLibraryEntry({
      id: 'video',
      kind: 'recording',
      lifecycle,
      source: { kind: 'recording', recordingId: 'video' },
    });
    const permanent = {
      ...base,
      id: 'permanent',
      lifecycle: { storageClass: 'library', updatedAt: 70, savedAt: 70 },
    };
    const trash = { ...base, id: 'trash', lifecycle: { ...lifecycle, trashedAt: 80 } };
    const tx = db.transaction(MEDIA_LIBRARY_STORE, 'readwrite');
    await Promise.all([base, recording, permanent, trash].map((row) => tx.store.put(row)));
    await tx.done;

    await expect(
      cleanupDrafts({
        includeUnexpired: true,
        now: 100,
        policy: { ...DEFAULT_LOCAL_STORAGE_POLICY, cleanupEnabled: false },
      })
    ).resolves.toEqual({ movedCount: 2, movedIds: [base.id, recording.id], retainedCount: 0 });
    for (const { id } of [base, recording])
      await expect(db.get(MEDIA_LIBRARY_STORE, id)).resolves.toMatchObject({
        lifecycle: { ...lifecycle, trashedAt: 100 },
      });
    await expect(db.get(MEDIA_LIBRARY_STORE, permanent.id)).resolves.toEqual(permanent);
    await expect(db.get(MEDIA_LIBRARY_STORE, trash.id)).resolves.toEqual(trash);
  });

  it('retries interrupted version 82 backfill and indexes only active temporary media', async () => {
    await seedDatabaseVersion(82, betaV82Fixture.domainVersions, 44);
    const old = await openDB(DB_NAME);
    const recording = createSeededRecords(44)[MEDIA_LIBRARY_STORE][0]!;
    const lifecycle = { storageClass: 'temporary', savedAt: null, updatedAt: 10 };
    const draft = {
      ...recording,
      id: 'expired-ordinary',
      source: { kind: 'screenshot' },
      lifecycle,
    };
    const trash = { ...draft, id: 'trash', lifecycle: { ...lifecycle, trashedAt: 20 } };
    const legacy = { ...draft, id: 'legacy', lifecycle: undefined };
    const lateDraft = { ...draft, id: 'zzz-expired-ordinary' };
    const tx = old.transaction(MEDIA_LIBRARY_STORE, 'readwrite');
    await Promise.all([
      tx.store.put(draft),
      tx.store.put(trash),
      tx.store.put(legacy),
      tx.store.put(lateDraft),
      ...Array.from({ length: 130 }, (_, index) =>
        tx.store.put({ ...legacy, id: `permanent-${index}` })
      ),
    ]);
    await tx.done;
    old.close();

    const put = IDBObjectStore.prototype.put;
    let abortUpgrade: (() => void) | undefined;
    const staged = vi.fn();
    const interrupt = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?
    ) {
      const request = put.call(this, value, key);
      if (this.name === MEDIA_LIBRARY_STORE)
        request.addEventListener('success', () => {
          staged();
          abortUpgrade?.();
        });
      return request;
    });
    try {
      await expect(
        openDB(DB_NAME, DB_VERSION, {
          upgrade(database, oldVersion, newVersion, transaction) {
            abortUpgrade = () => transaction.abort();
            handleDatabaseUpgrade(database, oldVersion, newVersion, transaction);
          },
        })
      ).rejects.toThrow();
      expect(staged).toHaveBeenCalledOnce();
    } finally {
      interrupt.mockRestore();
    }
    const rolledBack = await openDB(DB_NAME);
    try {
      expect(rolledBack.version).toBe(82);
      expect(
        rolledBack.transaction(MEDIA_LIBRARY_STORE).store.indexNames.contains(DRAFT_EXPIRY_INDEX)
      ).toBe(false);
      await expect(rolledBack.get(MEDIA_LIBRARY_STORE, draft.id)).resolves.toEqual(draft);
    } finally {
      rolledBack.close();
    }

    const core = await loadFreshCore();
    const upgraded = await core.initDB();
    openedDatabases.add(upgraded);
    const records = await upgraded.getAllFromIndex(
      MEDIA_LIBRARY_STORE,
      DRAFT_EXPIRY_INDEX,
      IDBKeyRange.bound(['ordinary'], ['ordinary', 10, []])
    );
    expect(records).toEqual([draft, lateDraft]);
    await expect(upgraded.get(MEDIA_LIBRARY_STORE, 'trash')).resolves.toEqual(trash);
    await expect(upgraded.get(MEDIA_LIBRARY_STORE, 'legacy')).resolves.toEqual(legacy);
  });

  it('retains DB 82 if the expiry index reserve is refused and fences the earlier reader', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 82,
      sourceDomainVersions: betaV82Fixture.domainVersions,
      sourceMediaLibraryVersion: 56,
      abortedTargetVersion: 83,
      abortedMediaLibraryVersion: 57,
      requiredBytesToCurrent: DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 44,
    });
    const upgraded = await readDatabaseSnapshot();
    await expectOlderReaderRefusesDatabase(
      82,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      upgraded.serialized
    );
  });

  it('retains DB 81 across quota refusal and an aborted index build, then fences earlier readers', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 81,
      sourceDomainVersions: betaV81Fixture.domainVersions,
      sourceMediaLibraryVersion: 55,
      abortedTargetVersion: 82,
      abortedMediaLibraryVersion: 56,
      requiredBytesToCurrent:
        SOURCE_INDEX_BYTES_WITH_ONE_MEDIA_ROW + DRAFT_INDEX_BYTES_WITH_ONE_MEDIA_ROW,
      advancedSchemaVersion: 44,
    });
    const upgraded = await readDatabaseSnapshot();
    await expectOlderReaderRefusesDatabase(
      81,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      upgraded.serialized
    );
  });

  it('indexes legacy media aliases and keeps source kind and identity exact', async () => {
    await seedDatabaseVersion(81, betaV81Fixture.domainVersions, 44);
    const old = await openDB(DB_NAME);
    const recording = createSeededRecords(44)[MEDIA_LIBRARY_STORE][0]!;
    const projectAlias = {
      ...recording,
      id: 'legacy-project-alias',
      source: { kind: 'project-asset', projectAssetId: 'source-shared-id' },
    };
    const recordingAlias = {
      ...recording,
      id: 'legacy-recording-alias',
      source: { kind: 'recording', recordingId: 'source-shared-id' },
    };
    const tx = old.transaction(MEDIA_LIBRARY_STORE, 'readwrite');
    expect([...tx.store.indexNames]).not.toContain(MEDIA_RECORDING_SOURCE_INDEX);
    await tx.store.put(projectAlias);
    await tx.store.put(recordingAlias);
    await tx.done;
    old.close();

    const core = await loadFreshCore();
    const upgraded = await core.initDB();
    openedDatabases.add(upgraded);
    await expect(
      upgraded.getAllFromIndex(MEDIA_LIBRARY_STORE, MEDIA_RECORDING_SOURCE_INDEX, [
        'recording',
        'source-shared-id',
      ])
    ).resolves.toEqual([recordingAlias]);
    await expect(
      upgraded.getAllFromIndex(MEDIA_LIBRARY_STORE, MEDIA_PROJECT_ASSET_SOURCE_INDEX, [
        'project-asset',
        'source-shared-id',
      ])
    ).resolves.toEqual([projectAlias]);
    await expect(
      upgraded.getAllFromIndex(MEDIA_LIBRARY_STORE, MEDIA_RECORDING_SOURCE_INDEX, [
        'project-asset',
        'source-shared-id',
      ])
    ).resolves.toEqual([]);

    const replaced = { ...recordingAlias, source: { kind: 'recording', recordingId: 'rebound' } };
    await upgraded.put(MEDIA_LIBRARY_STORE, replaced);
    await expect(
      upgraded.getAllFromIndex(MEDIA_LIBRARY_STORE, MEDIA_RECORDING_SOURCE_INDEX, [
        'recording',
        'source-shared-id',
      ])
    ).resolves.toEqual([]);
    await expect(
      upgraded.getAllFromIndex(MEDIA_LIBRARY_STORE, MEDIA_RECORDING_SOURCE_INDEX, [
        'recording',
        'rebound',
      ])
    ).resolves.toEqual([replaced]);
  });
});

it('rolls back a failed promotion and admits an alias rebind from the earlier writer on retry', async () => {
  const core = await loadFreshCore();
  const db = await core.initDB();
  openedDatabases.add(db);
  const { promoteStoredItem } = await import('../../library-lifecycle/promotion');
  const lifecycle = { storageClass: 'temporary', savedAt: null, updatedAt: 100 };
  const base = createVideoProjectEntryWithMediaClip({
    baseRecordingId: 'style-source-rec',
    source: { kind: 'recording', recordingId: 'style-source-rec' },
  });
  const project = { ...base, lifecycle };
  const recording = { ...createSeededRecords(44)[STORE_NAME][0]!, lifecycle };
  const keptAlias = { ...createSeededRecords(44)[MEDIA_LIBRARY_STORE][0]!, lifecycle };
  const replacedAlias = { ...keptAlias, id: 'legacy-alias' };
  const target = { kind: 'video-project' as const, id: project.id };
  await Promise.all([
    db.put(VIDEO_PROJECTS_STORE, project),
    db.put(STORE_NAME, recording),
    db.put(MEDIA_LIBRARY_STORE, keptAlias),
    db.put(MEDIA_LIBRARY_STORE, replacedAlias),
    db.put(AGGREGATE_PRESENTATIONS_STORE, {
      aggregateKind: 'video-project',
      aggregateId: project.id,
      presentationRevision: project.workspaceRevision,
      thumbnailBlob: new Blob(['fixture']),
      updatedAt: 100,
    }),
  ]);
  const readLifecycles = async () =>
    Promise.all([
      db.get(VIDEO_PROJECTS_STORE, project.id),
      db.get(STORE_NAME, 'style-source-rec'),
      db.get(MEDIA_LIBRARY_STORE, 'recording:style-source-rec'),
      db.get(MEDIA_LIBRARY_STORE, replacedAlias.id),
    ]).then((rows) => rows.map((row) => row?.lifecycle.storageClass));

  const temporary = ['temporary', 'temporary', 'temporary', 'temporary'];
  await expect(promoteStoredItem(target)).rejects.toThrow('Linked project asset');
  expect(await readLifecycles()).toEqual(temporary);
  await db.put(PROJECT_ASSETS_STORE, {
    id: 'project-asset-1',
    assetId: 'private-body',
    createdAt: 100,
    mimeType: 'video/webm',
    size: 1,
  });

  const getAll = IDBIndex.prototype.getAll;
  const stageWrite = vi.spyOn(IDBObjectStore.prototype, 'put');
  const interruptIndex = vi.spyOn(IDBIndex.prototype, 'getAll').mockImplementation(function (
    this: IDBIndex,
    ...args: Parameters<IDBIndex['getAll']>
  ) {
    if (this.name === MEDIA_RECORDING_SOURCE_INDEX) throw new Error('Late index read failed');
    return getAll.apply(this, args);
  });
  try {
    await expect(promoteStoredItem(target)).rejects.toThrow('Late index read failed');
    expect(interruptIndex).toHaveBeenCalled();
    expect(stageWrite.mock.calls[0]?.[0]).toMatchObject({
      id: 'style-source-rec',
      lifecycle: { storageClass: 'library' },
    });
    expect(await readLifecycles()).toEqual(temporary);
  } finally {
    interruptIndex.mockRestore();
    stageWrite.mockRestore();
  }

  // The native transaction queue orders rebind before selection in the competing promotion.
  const writer = db.transaction(MEDIA_LIBRARY_STORE, 'readwrite');
  const removeOldBinding = writer.store.delete(replacedAlias.id);
  const rebound = writer.store.add({
    ...replacedAlias,
    source: { kind: 'recording', recordingId: 'different-source' },
  });
  const promoted = promoteStoredItem(target);
  const [, , , promotedMediaIds] = await Promise.all([
    removeOldBinding,
    rebound,
    writer.done,
    promoted,
  ]);
  expect(promotedMediaIds).toEqual(['recording:style-source-rec']);
  await expect(promoteStoredItem(target)).resolves.toBeUndefined();
  expect(await readLifecycles()).toEqual(['library', 'library', 'library', 'temporary']);
  expect(await db.get(MEDIA_LIBRARY_STORE, replacedAlias.id)).toMatchObject({
    source: { kind: 'recording', recordingId: 'different-source' },
  });
});

it('admits an existing database 89 with its Gallery workspace history intact', async () => {
  await seedDatabaseVersion(89, betaV89Fixture.domainVersions, 46);
  const before = await readDatabaseSnapshot();
  const core = await loadFreshCore();
  const db = await core.initDB();
  openedDatabases.add(db);
  const upgraded = await readDatabaseSnapshot();
  expect(upgraded.version).toBe(DB_VERSION);
  expect(upgraded.stores).toEqual(before.stores);
  expect(upgraded.contracts).toContainEqual({
    domainId: 'mediaLibrary',
    schemaVersion: CURRENT_MEDIA_LIBRARY_VERSION,
  });
  await expectOlderReaderRefusesDatabase(
    89,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
  expect(upgraded.contracts).toContainEqual({ domainId: 'videoProjects', schemaVersion: 22 });
});

it('retains DB90 across refused and interrupted Source batch admission, then fences the old writer', async () => {
  expectContractOnlyFixtureMetadata(betaV90Fixture, betaV91Fixture, 62, 63);
  await runAdmissionFenceLifecycle({
    sourceVersion: 90,
    sourceDomainVersions: betaV90Fixture.domainVersions,
    sourceMediaLibraryVersion: 62,
    abortedTargetVersion: 91,
    abortedMediaLibraryVersion: 63,
    requiredBytesToCurrent: 2 * 64 * 1024,
    advancedSchemaVersion: 46,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    90,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

it('recovers DB91 from failed mixed history admission and fences the old writer on upgrade', async () => {
  expectContractOnlyFixtureMetadata(betaV91Fixture, betaV92Fixture, 63, 64);
  await runAdmissionFenceLifecycle({
    sourceVersion: 91,
    sourceDomainVersions: betaV91Fixture.domainVersions,
    sourceMediaLibraryVersion: 63,
    abortedTargetVersion: 92,
    abortedMediaLibraryVersion: 64,
    requiredBytesToCurrent: 64 * 1024,
    advancedSchemaVersion: 46,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    91,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

describe('Trash root index DB 92 to 93 admission', () => {
  it('retains DB92 across quota refusal and aborted upgrade, then upgrades and fences DB92 readers', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 92,
      sourceDomainVersions: betaV92Fixture.domainVersions,
      sourceMediaLibraryVersion: 64,
      abortedTargetVersion: 93,
      abortedMediaLibraryVersion: 65,
      requiredBytesToCurrent: 0,
      advancedSchemaVersion: 46,
    });
    const upgraded = await readDatabaseSnapshot();
    expect(upgraded.contracts).toContainEqual({
      domainId: 'mediaLibrary',
      schemaVersion: CURRENT_MEDIA_LIBRARY_VERSION,
    });
    expect(upgraded.contracts).toContainEqual({ domainId: 'videoProjects', schemaVersion: 22 });
    await expectOlderReaderRefusesDatabase(
      92,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      upgraded.serialized
    );
  });

  it('rolls back index creation, preserves unreadable rows, and succeeds on retry', async () => {
    await seedDatabaseVersion(92, betaV92Fixture.domainVersions, 46);
    const legacy = await openDB(DB_NAME, 92);
    const unreadableMedia = { id: 'corrupt-media', lifecycle: { trashedAt: 10 }, broken: true };
    const missingLifecycleImage = { aggregateId: 'legacy-inline-image', updatedAt: 100 };
    const trashedImage = {
      aggregateId: 'trashed-image-project',
      lifecycle: { storageClass: 'library', savedAt: 10, updatedAt: 20, trashedAt: 0 },
      updatedAt: 20,
    };
    await legacy.put(MEDIA_LIBRARY_STORE, unreadableMedia);
    await legacy.put(IMAGE_WORKSPACES_STORE, missingLifecycleImage);
    await legacy.put(IMAGE_WORKSPACES_STORE, trashedImage);
    legacy.close();

    const before = await readDatabaseSnapshot();
    const core = await loadFreshCore();
    const nativeCreateIndex = IDBObjectStore.prototype.createIndex;
    const started: string[] = [];
    const interruption = vi
      .spyOn(IDBObjectStore.prototype, 'createIndex')
      .mockImplementation(function (
        this: IDBObjectStore,
        ...args: Parameters<IDBObjectStore['createIndex']>
      ) {
        if (args[0] === TRASHED_AT_INDEX) {
          started.push(this.name);
          if (this.name === VIDEO_WORKSPACES_STORE) {
            throw new DOMException('Trash index space unavailable', 'QuotaExceededError');
          }
        }
        return nativeCreateIndex.apply(this, args);
      });
    try {
      await expect(core.initDB()).rejects.toThrow();
    } finally {
      interruption.mockRestore();
    }

    expect(started).toEqual([...TRASHED_AT_STORES]);
    expect(await readDatabaseSnapshot()).toEqual(before);

    const rolledBack = await openDB(DB_NAME);
    try {
      expect(rolledBack.version).toBe(92);
      const tx = rolledBack.transaction([...TRASHED_AT_STORES]);
      for (const name of TRASHED_AT_STORES) {
        expect(tx.objectStore(name).indexNames.contains(TRASHED_AT_INDEX)).toBe(false);
      }
      expect(await tx.objectStore(MEDIA_LIBRARY_STORE).get(unreadableMedia.id)).toEqual(
        unreadableMedia
      );
      expect(
        await tx.objectStore(IMAGE_WORKSPACES_STORE).get(missingLifecycleImage.aggregateId)
      ).toEqual(missingLifecycleImage);
      expect(await tx.objectStore(IMAGE_WORKSPACES_STORE).get(trashedImage.aggregateId)).toEqual(
        trashedImage
      );
      await tx.done;
    } finally {
      rolledBack.close();
    }

    const ready = await core.initDB();
    openedDatabases.add(ready);
    const tx = ready.transaction([...TRASHED_AT_STORES]);
    for (const name of TRASHED_AT_STORES) {
      expect(tx.objectStore(name).indexNames.contains(TRASHED_AT_INDEX)).toBe(true);
    }
    expect(await tx.objectStore(MEDIA_LIBRARY_STORE).get(unreadableMedia.id)).toEqual(
      unreadableMedia
    );
    expect(
      await tx.objectStore(IMAGE_WORKSPACES_STORE).get(missingLifecycleImage.aggregateId)
    ).toEqual(missingLifecycleImage);
    expect(await tx.objectStore(IMAGE_WORKSPACES_STORE).get(trashedImage.aggregateId)).toEqual(
      trashedImage
    );
    await tx.done;
    expect((await readDatabaseSnapshot()).serialized).toBe(before.serialized);
  });

  it('reads sparse Trash rows and updates the index on restore and recreation', async () => {
    await seedDatabaseVersion(92, betaV92Fixture.domainVersions, 46);
    const cutoff = 500;
    const baseMedia = createMediaLibraryEntry({
      id: 'media-active',
      lifecycle: { storageClass: 'library', savedAt: 10, updatedAt: 10 },
      source: { kind: 'screenshot' },
    });
    const mediaZeroHidden = {
      ...baseMedia,
      id: 'media-zero-hidden',
      savedIndependently: false,
      lifecycle: { storageClass: 'temporary' as const, savedAt: null, updatedAt: 10, trashedAt: 0 },
    };
    const mediaCutoff = {
      ...baseMedia,
      id: 'media-cutoff',
      lifecycle: {
        storageClass: 'library' as const,
        savedAt: 10,
        updatedAt: 10,
        trashedAt: cutoff,
      },
    };
    const mediaAfterCutoff = {
      ...baseMedia,
      id: 'media-after',
      lifecycle: {
        storageClass: 'library' as const,
        savedAt: 10,
        updatedAt: 10,
        trashedAt: cutoff + 1,
      },
    };
    const mediaMissingLifecycle = { ...baseMedia, id: 'media-no-lifecycle', lifecycle: undefined };
    const mediaCorruptLifecycle = {
      ...baseMedia,
      id: 'media-corrupt-lifecycle',
      lifecycle: { storageClass: 'library', savedAt: 10, updatedAt: 10, trashedAt: 'bad-ts' },
    };
    const mediaCorruptRow = {
      id: 'media-corrupt-row',
      lifecycle: { storageClass: 'library', savedAt: 10, updatedAt: 10, trashedAt: 50 },
    };

    const baseProject = createVideoProjectEntryWithMediaClip({
      baseRecordingId: 'style-source-rec',
      source: { kind: 'recording', recordingId: 'style-source-rec' },
    });
    const projectActive = {
      ...baseProject,
      id: 'project-active',
      project: { ...baseProject.project, id: 'project-active' },
      lifecycle: { storageClass: 'library' as const, savedAt: 10, updatedAt: 10 },
    };
    const projectZero = {
      ...baseProject,
      id: 'project-zero',
      project: { ...baseProject.project, id: 'project-zero' },
      lifecycle: { storageClass: 'library' as const, savedAt: 10, updatedAt: 10, trashedAt: 0 },
    };
    const projectCutoff = {
      ...baseProject,
      id: 'project-cutoff',
      project: { ...baseProject.project, id: 'project-cutoff' },
      lifecycle: {
        storageClass: 'library' as const,
        savedAt: 10,
        updatedAt: 10,
        trashedAt: cutoff,
      },
    };
    const projectAfter = {
      ...baseProject,
      id: 'project-after',
      project: { ...baseProject.project, id: 'project-after' },
      lifecycle: {
        storageClass: 'library' as const,
        savedAt: 10,
        updatedAt: 10,
        trashedAt: cutoff + 1,
      },
    };
    const projectCorruptRow = {
      id: 'project-corrupt-row',
      lifecycle: { storageClass: 'library', savedAt: 10, updatedAt: 10, trashedAt: 10 },
    };

    const seededQuickEdit = createSeededRecords(46)[VIDEO_WORKSPACES_STORE][0]!;
    const quickEditZero = {
      ...seededQuickEdit,
      aggregateId: 'qe-zero',
      project: {
        name: 'QE Zero',
        lifecycle: { savedAt: 10, storageClass: 'library', updatedAt: 10, trashedAt: 0 },
      },
    };
    const quickEditCutoff = {
      ...seededQuickEdit,
      aggregateId: 'qe-cutoff',
      project: {
        name: 'QE Cutoff',
        lifecycle: { savedAt: 10, storageClass: 'library', updatedAt: 10, trashedAt: cutoff },
      },
    };
    const quickEditAfter = {
      ...seededQuickEdit,
      aggregateId: 'qe-after',
      project: {
        name: 'QE After',
        lifecycle: { savedAt: 10, storageClass: 'library', updatedAt: 10, trashedAt: cutoff + 1 },
      },
    };
    const quickEditCorruptCursor = {
      ...quickEditZero,
      aggregateId: 'qe-corrupt-cursor',
      cursor: Number.MAX_SAFE_INTEGER,
    };
    const quickEditCorruptLifecycle = {
      ...seededQuickEdit,
      aggregateId: 'qe-corrupt',
      project: {
        name: 123,
        lifecycle: { savedAt: 10, storageClass: 'library', updatedAt: 10, trashedAt: 10 },
      },
    };

    const imageDocument = createPersistedEditorDocumentFixture(createEditorDocumentFixture());
    const createImageProject = (aggregateId: string, trashedAt?: number) => ({
      aggregateId,
      sourceMediaId: baseMedia.id,
      document: imageDocument,
      revision: 1,
      sourceUrl: null,
      sourceTitle: null,
      createdAt: 1,
      updatedAt: 10,
      lifecycle: {
        storageClass: 'library',
        savedAt: 10,
        updatedAt: 10,
        ...(trashedAt === undefined ? {} : { trashedAt }),
      },
    });
    const imageActive = createImageProject('img-active');
    const imageZero = createImageProject('img-zero', 0);
    const imageCutoff = createImageProject('img-cutoff', cutoff);
    const imageAfter = createImageProject('img-after', cutoff + 1);
    const imageCorrupt = { ...createImageProject('img-corrupt', 10), document: { version: 999 } };

    const legacy = await openDB(DB_NAME, 92);
    const seedTx = legacy.transaction(
      [
        MEDIA_LIBRARY_STORE,
        THUMBNAILS_STORE,
        VIDEO_PROJECTS_STORE,
        VIDEO_WORKSPACES_STORE,
        IMAGE_WORKSPACES_STORE,
      ],
      'readwrite'
    );
    await Promise.all([
      ...[
        baseMedia,
        mediaZeroHidden,
        mediaCutoff,
        mediaAfterCutoff,
        mediaMissingLifecycle,
        mediaCorruptLifecycle,
        mediaCorruptRow,
      ].map((row) => seedTx.objectStore(MEDIA_LIBRARY_STORE).put(row)),
      seedTx.objectStore(THUMBNAILS_STORE).put({
        assetId: mediaZeroHidden.id,
        blob: new Blob(['hidden-thumb']),
        createdAt: 10,
      }),
      seedTx.objectStore(THUMBNAILS_STORE).put({
        assetId: baseMedia.id,
        blob: new Blob(['active-thumb']),
        createdAt: 10,
      }),
      ...[projectActive, projectZero, projectCutoff, projectAfter, projectCorruptRow].map((row) =>
        seedTx.objectStore(VIDEO_PROJECTS_STORE).put(row)
      ),
      ...[
        quickEditZero,
        quickEditCutoff,
        quickEditAfter,
        quickEditCorruptLifecycle,
        quickEditCorruptCursor,
      ].map((row) => seedTx.objectStore(VIDEO_WORKSPACES_STORE).put(row)),
      ...[imageActive, imageZero, imageCutoff, imageAfter, imageCorrupt].map((row) =>
        seedTx.objectStore(IMAGE_WORKSPACES_STORE).put(row)
      ),
    ]);
    await seedTx.done;
    legacy.close();

    const core = await loadFreshCore();
    const db = await core.initDB();
    openedDatabases.add(db);

    const { listTrashedMediaLibrary } = await import('../../media-library');
    const { listTrashedVideoProjectEntries } = await import('../../projects');
    const { listTrashedVideoWorkspaceSummaries, listVideoWorkspaceSummaries } =
      await import('../../review-workspaces/summaries');
    const { listTrashedImageWorkspaceProjects } =
      await import('../../image-workspaces/trash-queries');

    const fullReads = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    const indexedReads = vi.spyOn(IDBIndex.prototype, 'getAll');
    try {
      await Promise.all([
        listTrashedMediaLibrary({ maxTrashedAt: cutoff, includeProjectRetained: true }),
        listTrashedVideoProjectEntries({ maxTrashedAt: cutoff }),
        listTrashedVideoWorkspaceSummaries({ maxTrashedAt: cutoff }),
        listTrashedImageWorkspaceProjects({ maxTrashedAt: cutoff }),
      ]);
      expect(fullReads).not.toHaveBeenCalled();
      const indexedStores = indexedReads.mock.contexts.flatMap((context) =>
        context instanceof IDBIndex && context.name === TRASHED_AT_INDEX
          ? [context.objectStore.name]
          : []
      );
      expect(indexedStores.sort()).toEqual([...TRASHED_AT_STORES].sort());
    } finally {
      indexedReads.mockRestore();
      fullReads.mockRestore();
    }

    const thumbGetAllKeys = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys');
    try {
      const expiredMedia = await listTrashedMediaLibrary({
        includeProjectRetained: true,
        maxTrashedAt: cutoff,
      });
      expect(expiredMedia.map((item) => [item.id, item.hasThumbnail])).toEqual([
        [mediaZeroHidden.id, true],
        [mediaCutoff.id, false],
      ]);
      expect(thumbGetAllKeys).not.toHaveBeenCalled();

      const allTrashedMedia = await listTrashedMediaLibrary({ includeProjectRetained: true });
      expect(allTrashedMedia.map((item) => item.id)).toEqual([
        mediaZeroHidden.id,
        mediaCutoff.id,
        mediaAfterCutoff.id,
      ]);
      expect(
        await listTrashedMediaLibrary({ includeProjectRetained: true, maxTrashedAt: -1 })
      ).toEqual([]);
    } finally {
      thumbGetAllKeys.mockRestore();
    }

    const expiredVideos = await listTrashedVideoProjectEntries({ maxTrashedAt: cutoff });
    expect(expiredVideos.map((item) => item.id)).toEqual([projectZero.id, projectCutoff.id]);
    expect((await listTrashedVideoProjectEntries()).map((item) => item.id)).toEqual([
      projectZero.id,
      projectCutoff.id,
      projectAfter.id,
    ]);
    expect(await listTrashedVideoProjectEntries({ maxTrashedAt: -1 })).toEqual([]);

    expect(await listVideoWorkspaceSummaries()).toContainEqual(
      expect.objectContaining({
        aggregateId: quickEditCorruptCursor.aggregateId,
        unavailableReason: 'invalid-workspace',
      })
    );
    const expiredQuickEdits = await listTrashedVideoWorkspaceSummaries({ maxTrashedAt: cutoff });
    expect(expiredQuickEdits.map((item) => item.aggregateId)).toEqual([
      quickEditZero.aggregateId,
      quickEditCutoff.aggregateId,
    ]);
    expect((await listTrashedVideoWorkspaceSummaries()).map((item) => item.aggregateId)).toEqual([
      quickEditZero.aggregateId,
      quickEditCutoff.aggregateId,
      quickEditAfter.aggregateId,
    ]);
    expect(await listTrashedVideoWorkspaceSummaries({ maxTrashedAt: -1 })).toEqual([]);

    const controller = new AbortController();
    const expiredImages = await listTrashedImageWorkspaceProjects({
      maxTrashedAt: cutoff,
      signal: controller.signal,
    });
    expect(expiredImages.map((item) => item.aggregateId)).toEqual([
      imageZero.aggregateId,
      imageCutoff.aggregateId,
    ]);
    expect(
      (await listTrashedImageWorkspaceProjects({ maxTrashedAt: cutoff + 1 })).map(
        (item) => item.aggregateId
      )
    ).toEqual([imageZero.aggregateId, imageCutoff.aggregateId, imageAfter.aggregateId]);
    expect(await listTrashedImageWorkspaceProjects({ maxTrashedAt: -1 })).toEqual([]);
    controller.abort();
    await expect(
      listTrashedImageWorkspaceProjects({ maxTrashedAt: cutoff, signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });

    // Active rows remain untouched byte-for-byte after upgrade and reads.
    await expect(db.get(MEDIA_LIBRARY_STORE, baseMedia.id)).resolves.toEqual(baseMedia);
    await expect(db.get(VIDEO_PROJECTS_STORE, projectActive.id)).resolves.toEqual(projectActive);
    await expect(db.get(IMAGE_WORKSPACES_STORE, imageActive.aggregateId)).resolves.toEqual(
      imageActive
    );

    // Atomic index updates on restore (remove trashedAt) and recreate (delete + re-add with new trashedAt).
    await db.put(MEDIA_LIBRARY_STORE, {
      ...mediaCutoff,
      lifecycle: { storageClass: 'library', savedAt: 10, updatedAt: cutoff + 10 },
    });
    expect(
      (await listTrashedMediaLibrary({ includeProjectRetained: true, maxTrashedAt: cutoff })).map(
        (item) => item.id
      )
    ).toEqual([mediaZeroHidden.id]);

    const recreateTx = db.transaction(MEDIA_LIBRARY_STORE, 'readwrite');
    await recreateTx.store.delete(mediaZeroHidden.id);
    await recreateTx.store.add({
      ...mediaZeroHidden,
      lifecycle: {
        storageClass: 'temporary',
        savedAt: null,
        updatedAt: cutoff + 20,
        trashedAt: cutoff + 20,
      },
    });
    await recreateTx.done;

    expect(
      await listTrashedMediaLibrary({ includeProjectRetained: true, maxTrashedAt: cutoff })
    ).toEqual([]);
    expect(
      (await listTrashedMediaLibrary({ includeProjectRetained: true })).map((item) => [
        item.id,
        item.lifecycle?.trashedAt,
      ])
    ).toEqual([
      [mediaAfterCutoff.id, cutoff + 1],
      [mediaZeroHidden.id, cutoff + 20],
    ]);
  });
});

describe('Image catalogue summary store DB 93 to 94 admission', () => {
  it('refuses insufficient quota for a long Image title before opening DB94', async () => {
    await seedDatabaseVersion(93, betaV93Fixture.domainVersions, 46);
    const displayName = 'Заголовок'.repeat(10_000);
    const project = {
      aggregateId: 'legacy-long-title',
      sourceMediaId: 'original',
      createdAt: 1,
      updatedAt: 2,
      revision: 1,
      sourceTitle: null,
      sourceUrl: null,
      document: {
        ...createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'image-original'),
        displayName,
      },
    };
    const old = await openDB(DB_NAME, 93);
    const legacyDetail: { child?: object } = {};
    legacyDetail.child = legacyDetail;
    const invalidProject = {
      ...project,
      aggregateId: 'legacy-invalid-long-title',
      document: { ...project.document, displayName: displayName.repeat(10), legacyDetail },
    };
    const matchingKeys = projectRowReferenceKeys(IMAGE_WORKSPACES_STORE, project);
    try {
      const tx = old.transaction(IMAGE_WORKSPACES_STORE, 'readwrite');
      for (const row of [project, invalidProject]) {
        await tx.store.put(withRowReferenceMetadata(row, matchingKeys));
      }
      await tx.done;
    } finally {
      old.close();
    }

    const availableBytes = 100 * 1024;
    expect(new TextEncoder().encode(displayName).byteLength).toBeGreaterThan(availableBytes);
    estimateMock.mockResolvedValueOnce({ quota: availableBytes, usage: 0 });
    const admission = await loadFreshAdmission();
    const insufficientSpace = {
      availableBytes,
      databaseVersion: 93,
      status: 'insufficient-space',
      targetDatabaseVersion: DB_VERSION,
    };
    await expect(admission.inspectDatabaseAdmission()).resolves.toMatchObject(insufficientSpace);
    const core = await loadFreshCore();
    estimateMock.mockResolvedValueOnce({ quota: availableBytes, usage: 0 });
    await expect(core.initDB()).rejects.toMatchObject({ admission: insufficientSpace });
    const preserved = await openDB(DB_NAME, 93);
    try {
      expect(preserved.objectStoreNames.contains(IMAGE_WORKSPACE_SUMMARIES_STORE)).toBe(false);
      expect(await preserved.get(IMAGE_WORKSPACES_STORE, project.aggregateId)).toMatchObject(
        project
      );
    } finally {
      preserved.close();
    }
    estimateMock.mockResolvedValueOnce({
      quota:
        512 * 1024 +
        FREEZE_LANE_SETTINGS_ADMISSION_BYTES +
        REVIEW_WORKSPACE_FORMAT_6_ADMISSION_BYTES +
        REVIEW_WORKSPACE_FORMAT_7_ADMISSION_BYTES +
        INSERT_BATCH_ADMISSION_BYTES +
        REVIEW_SEQUENCE_ADMISSION_BYTES +
        FONT_LIBRARY_ADMISSION_BYTES +
        FOLDERS_ADMISSION_BYTES,
      usage: 0,
    });
    const upgraded = await core.initDB();
    openedDatabases.add(upgraded);
    expect(await upgraded.get(IMAGE_WORKSPACE_SUMMARIES_STORE, project.aggregateId)).toMatchObject({
      name: displayName,
    });
    expect(await upgraded.get(IMAGE_WORKSPACES_STORE, invalidProject.aggregateId)).toMatchObject({
      aggregateId: invalidProject.aggregateId,
    });
    expect(
      await upgraded.get(IMAGE_WORKSPACE_SUMMARIES_STORE, invalidProject.aggregateId)
    ).toBeUndefined();
  });

  it('retains DB93 across quota refusal and aborted upgrade, then upgrades and fences DB93 readers', async () => {
    await runAdmissionFenceLifecycle({
      sourceVersion: 93,
      sourceDomainVersions: betaV93Fixture.domainVersions,
      sourceMediaLibraryVersion: 65,
      abortedTargetVersion: 94,
      abortedMediaLibraryVersion: 66,
      requiredBytesToCurrent: 0,
      advancedSchemaVersion: 46,
    });
    const upgraded = await readDatabaseSnapshot();
    expect(upgraded.contracts).toContainEqual({
      domainId: 'mediaLibrary',
      schemaVersion: CURRENT_MEDIA_LIBRARY_VERSION,
    });
    await expectOlderReaderRefusesDatabase(
      93,
      DB_VERSION,
      CURRENT_MEDIA_LIBRARY_VERSION,
      upgraded.serialized
    );
  });

  it('retries an aborted v93 card backfill in the same core without rewriting projects', async () => {
    await seedDatabaseVersion(93, betaV93Fixture.domainVersions, 46);
    const baseDocument = createEditorDocumentFixture();
    const longDisplayName = `Unusual 🎨 ${'Название-'.repeat(24)}end`;
    const makeDoc = (assetId: string, displayName?: string, width = 1280, height = 720) => ({
      ...createPersistedEditorDocumentFixture(
        { ...baseDocument, canvasWidth: width, canvasHeight: height },
        assetId
      ),
      ...(displayName === undefined ? {} : { displayName }),
    });

    const activeLongName = {
      aggregateId: 'img-proj-active',
      sourceMediaId: 'orig-active',
      lifecycle: { storageClass: 'library' as const, savedAt: 100, updatedAt: 200 },
      createdAt: 100,
      updatedAt: 200,
      revision: 3,
      sourceTitle: null,
      sourceUrl: null,
      document: makeDoc('asset-active', `  ${longDisplayName}  `, 1440, 900),
    };
    const trashedMissingOriginal = {
      aggregateId: 'img-proj-trashed',
      sourceMediaId: 'missing-original',
      lifecycle: { storageClass: 'library' as const, savedAt: 50, updatedAt: 150, trashedAt: 150 },
      createdAt: 50,
      updatedAt: 150,
      revision: 2,
      sourceTitle: null,
      sourceUrl: null,
      document: makeDoc('asset-trashed', '   ', 800, 600),
    };
    const legacyStandalone = {
      aggregateId: 'img-legacy-standalone',
      createdAt: 10,
      updatedAt: 300,
      revision: 1,
      sourceTitle: null,
      sourceUrl: null,
      document: makeDoc('asset-legacy', 'Legacy Title'),
    };
    const invalidMediaDoc = {
      aggregateId: 'img-invalid-doc',
      sourceMediaId: 'orig-invalid',
      lifecycle: { storageClass: 'library' as const, savedAt: 10, updatedAt: 400 },
      createdAt: 10,
      updatedAt: 400,
      revision: 1,
      sourceTitle: null,
      sourceUrl: null,
      document: { broken: true },
    };
    const selfRefProject = {
      aggregateId: 'img-self-ref',
      sourceMediaId: 'img-self-ref',
      lifecycle: { storageClass: 'library' as const, savedAt: 10, updatedAt: 401 },
      createdAt: 10,
      updatedAt: 401,
      revision: 1,
      sourceTitle: null,
      sourceUrl: null,
      document: makeDoc('asset-self-ref', 'Self Ref'),
    };
    const tempLifecycleProject = {
      aggregateId: 'img-temp-lifecycle',
      sourceMediaId: 'orig-temp',
      lifecycle: { storageClass: 'temporary' as const, savedAt: null, updatedAt: 402 },
      createdAt: 10,
      updatedAt: 402,
      revision: 1,
      sourceTitle: null,
      sourceUrl: null,
      document: makeDoc('asset-temp', 'Temp Project'),
    };

    const seededRows = [
      activeLongName,
      trashedMissingOriginal,
      legacyStandalone,
      invalidMediaDoc,
      selfRefProject,
      tempLifecycleProject,
    ];
    const projectedV93Rows = seededRows.map((row) =>
      withRowReferenceMetadata(row, projectRowReferenceKeys(IMAGE_WORKSPACES_STORE, row))
    );

    const legacy = await openDB(DB_NAME, 93);
    try {
      const seedTx = legacy.transaction(IMAGE_WORKSPACES_STORE, 'readwrite');
      for (const row of projectedV93Rows) await seedTx.store.put(row);
      await seedTx.done;
    } finally {
      legacy.close();
    }

    // Only the two valid linked projects reserve summary space.
    estimateMock.mockResolvedValueOnce({ quota: 66 * 1024, usage: 0 });
    const quotaAdmission = await loadFreshAdmission();
    await expect(quotaAdmission.inspectDatabaseAdmission()).resolves.toMatchObject({
      availableBytes: 66 * 1024,
      databaseVersion: 93,
      requiredBytes:
        64 * 1024 +
        2 * 2048 +
        PROJECT_ORIGINAL_BYTES_WITH_SEEDED_ROW +
        FREEZE_AUDIO_PLACEMENT_ADMISSION_BYTES +
        FREEZE_LANE_SETTINGS_ADMISSION_BYTES +
        REVIEW_WORKSPACE_FORMAT_6_ADMISSION_BYTES +
        REVIEW_WORKSPACE_FORMAT_7_ADMISSION_BYTES +
        INSERT_BATCH_ADMISSION_BYTES +
        REVIEW_SEQUENCE_ADMISSION_BYTES +
        FONT_LIBRARY_ADMISSION_BYTES +
        FOLDERS_ADMISSION_BYTES,
      status: 'insufficient-space',
      targetDatabaseVersion: DB_VERSION,
    });

    const core = await loadFreshCore();
    const nativePut = IDBObjectStore.prototype.put;
    let summaryPutAttempts = 0;
    let firstSummaryWritten = false;
    let canonicalRewrites = 0;
    const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey
    ) {
      if (this.name === IMAGE_WORKSPACES_STORE) {
        canonicalRewrites += 1;
      }
      if (this.name === IMAGE_WORKSPACE_SUMMARIES_STORE) {
        summaryPutAttempts += 1;
        if (summaryPutAttempts === 1) {
          const request = nativePut.call(this, value, key);
          request.addEventListener(
            'success',
            () => {
              firstSummaryWritten = true;
            },
            { once: true }
          );
          return request;
        }
        throw new DOMException('Simulated mid-backfill quota error', 'QuotaExceededError');
      }
      return nativePut.call(this, value, key);
    });

    try {
      await expect(core.initDB()).rejects.toThrow();
      expect(firstSummaryWritten).toBe(true);
      expect(summaryPutAttempts).toBe(2);
      expect(canonicalRewrites).toBe(0);
    } finally {
      fault.mockRestore();
    }

    // Partial failure must roll back cleanly to v93 with no summary store and untouched canonical rows.
    const rolledBack = await openDB(DB_NAME);
    try {
      expect(rolledBack.version).toBe(93);
      expect(rolledBack.objectStoreNames.contains(IMAGE_WORKSPACE_SUMMARIES_STORE)).toBe(false);
      expect(await rolledBack.getAll(IMAGE_WORKSPACES_STORE)).toEqual(
        [...projectedV93Rows].sort((left, right) =>
          String((left as { aggregateId: string }).aggregateId).localeCompare(
            String((right as { aggregateId: string }).aggregateId)
          )
        )
      );
    } finally {
      rolledBack.close();
    }

    // Retry through the exact same core.initDB() instance succeeds without rewriting canonical rows.
    const watchCanonicalWrites = vi.spyOn(IDBObjectStore.prototype, 'put');
    try {
      const upgraded = await core.initDB();
      openedDatabases.add(upgraded);
      expect(upgraded.version).toBe(DB_VERSION);
      const writtenToCanonical = watchCanonicalWrites.mock.contexts.filter(
        (context) => context instanceof IDBObjectStore && context.name === IMAGE_WORKSPACES_STORE
      );
      expect(writtenToCanonical).toHaveLength(0);

      // Canonical rows are preserved untouched (readable through wrapped adapter without private fields).
      for (const row of seededRows) {
        expect(await upgraded.get(IMAGE_WORKSPACES_STORE, row.aggregateId)).toEqual(row);
      }

      // Only the 2 valid linked projects are backfilled, preserving full unusual displayName.
      const { listImageWorkspaceProjectSummaries } = await import('../../image-workspaces/read');
      expect(await listImageWorkspaceProjectSummaries()).toEqual([
        {
          aggregateId: activeLongName.aggregateId,
          sourceMediaId: activeLongName.sourceMediaId,
          name: longDisplayName,
          lifecycle: activeLongName.lifecycle,
          createdAt: activeLongName.createdAt,
          updatedAt: activeLongName.updatedAt,
          revision: activeLongName.revision,
          width: 1440,
          height: 900,
        },
        {
          aggregateId: trashedMissingOriginal.aggregateId,
          sourceMediaId: trashedMissingOriginal.sourceMediaId,
          name: null,
          lifecycle: trashedMissingOriginal.lifecycle,
          createdAt: trashedMissingOriginal.createdAt,
          updatedAt: trashedMissingOriginal.updatedAt,
          revision: trashedMissingOriginal.revision,
          width: 800,
          height: 600,
        },
      ]);
    } finally {
      watchCanonicalWrites.mockRestore();
    }
  });
});

it('backfills original candidates atomically, retries and selects only current keys', async () => {
  await seedDatabaseVersion(94, betaV94Fixture.domainVersions, 46);
  const old = await openDB(DB_NAME, 94);
  const original = {
    ...createSeededRecords(46)[MEDIA_LIBRARY_STORE][0]!,
    id: 'hidden-original',
    savedIndependently: false,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  };
  const invalid = {
    ...original,
    id: 'malformed',
    size: 'invalid',
    [ROW_REFERENCE_FIELD]: [COLLECTABLE_PROJECT_ORIGINAL],
  };
  const oldTx = old.transaction(MEDIA_LIBRARY_STORE, 'readwrite');
  await Promise.all([
    oldTx.store.put(original),
    oldTx.store.put(invalid),
    ...Array.from({ length: 130 }, (_, index) =>
      oldTx.store.put({ ...original, id: `saved-${index}`, savedIndependently: true })
    ),
  ]);
  await oldTx.done;
  old.close();

  const before = await readDatabaseSnapshot();
  const nativePut = IDBObjectStore.prototype.put;
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?
  ) {
    const request = nativePut.call(this, value, key);
    if (this.name === MEDIA_LIBRARY_STORE && this.transaction.mode === 'versionchange')
      request.addEventListener('success', () => this.transaction.abort(), { once: true });
    return request;
  });
  const core = await loadFreshCore();
  estimateMock.mockResolvedValueOnce({ quota: 64 * 1024, usage: 0 });
  await expect(core.initDB()).rejects.toMatchObject({
    admission: { databaseVersion: 94, status: 'insufficient-space' },
  });
  expect(await readDatabaseSnapshot()).toEqual(before);
  try {
    await expect(core.initDB()).rejects.toThrow();
  } finally {
    fault.mockRestore();
  }
  expect(await readDatabaseSnapshot()).toEqual(before);

  const [db, shared] = await Promise.all([core.initDB(), core.initDB()]);
  openedDatabases.add(db);
  expect(shared).toBe(db);
  const { listCollectableProjectOriginalIds } = await import('../../media-library/index.library');
  const expectSelection = async (ids: string[]) => {
    const scan = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    const storeKeys = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys');
    const indexed = vi.spyOn(IDBIndex.prototype, 'getAllKeys');
    try {
      await expect(
        listCollectableProjectOriginalIds(new AbortController().signal)
      ).resolves.toEqual(ids);
      expect(scan).not.toHaveBeenCalled();
      expect(storeKeys).not.toHaveBeenCalled();
      expect(indexed).toHaveBeenCalledExactlyOnceWith(COLLECTABLE_PROJECT_ORIGINAL);
    } finally {
      scan.mockRestore();
      storeKeys.mockRestore();
      indexed.mockRestore();
    }
  };
  await expectSelection([original.id]);
  await expect(db.get(MEDIA_LIBRARY_STORE, original.id)).resolves.toEqual(original);

  const moveToTrash = db.put(MEDIA_LIBRARY_STORE, {
    ...original,
    lifecycle: { ...original.lifecycle, trashedAt: 2 },
  });
  const restore = db.put(MEDIA_LIBRARY_STORE, original);
  await Promise.all([moveToTrash, restore]);
  await expectSelection([original.id]);

  const recreate = db.transaction(MEDIA_LIBRARY_STORE, 'readwrite');
  await recreate.store.delete(original.id);
  await recreate.store.add({ ...original, savedIndependently: true });
  await recreate.done;
  await expectSelection([]);
});

it('retains DB95 through refused Freeze audio admission, abort, and retry and fences the previous writer', async () => {
  await runAdmissionFenceLifecycle({
    sourceVersion: 95,
    sourceDomainVersions: betaV95Fixture.domainVersions,
    sourceMediaLibraryVersion: 67,
    abortedTargetVersion: 96,
    abortedMediaLibraryVersion: 68,
    requiredBytesToCurrent: 0,
    advancedSchemaVersion: 47,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    95,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

it('retains DB96 through refused Freeze lane settings admission, abort, and retry', async () => {
  await runAdmissionFenceLifecycle({
    sourceVersion: 96,
    sourceDomainVersions: betaV96Fixture.domainVersions,
    sourceMediaLibraryVersion: 68,
    abortedTargetVersion: 97,
    abortedMediaLibraryVersion: 69,
    requiredBytesToCurrent: 0,
    advancedSchemaVersion: 48,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    96,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

it('retains DB97 through refused format 6 admission, abort, and retry and fences DB97 readers', async () => {
  expectContractOnlyFixtureMetadata(betaV97Fixture, betaV98Fixture, 69, 70);
  await runAdmissionFenceLifecycle({
    sourceVersion: 97,
    sourceDomainVersions: betaV97Fixture.domainVersions,
    sourceMediaLibraryVersion: 69,
    abortedTargetVersion: 98,
    abortedMediaLibraryVersion: 70,
    requiredBytesToCurrent: 0,
    advancedSchemaVersion: 49,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    97,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

it('retains DB98 through refused format 7 admission, abort, and retry and fences DB98 readers', async () => {
  expectContractOnlyFixtureMetadata(betaV98Fixture, betaV99Fixture, 70, 71);
  await runAdmissionFenceLifecycle({
    sourceVersion: 98,
    sourceDomainVersions: betaV98Fixture.domainVersions,
    sourceMediaLibraryVersion: 70,
    abortedTargetVersion: 99,
    abortedMediaLibraryVersion: 71,
    requiredBytesToCurrent: 0,
    advancedSchemaVersion: 49,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    98,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

it('retains DB99 through refused mixed insertion admission, abort, and retry and fences DB99 readers', async () => {
  expectContractOnlyFixtureMetadata(betaV99Fixture, betaV100Fixture, 71, 72);
  await runAdmissionFenceLifecycle({
    sourceVersion: 99,
    sourceDomainVersions: betaV99Fixture.domainVersions,
    sourceMediaLibraryVersion: 71,
    abortedTargetVersion: 100,
    abortedMediaLibraryVersion: 72,
    requiredBytesToCurrent: 0,
    advancedSchemaVersion: 49,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    99,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

it('preserves DB100 on refused sequence admission or abort, retries and fences DB100 writers', async () => {
  expectContractOnlyFixtureMetadata(betaV100Fixture, betaV101Fixture, 72, 73);
  await runAdmissionFenceLifecycle({
    sourceVersion: 100,
    sourceDomainVersions: betaV100Fixture.domainVersions,
    sourceMediaLibraryVersion: 72,
    abortedTargetVersion: 101,
    abortedMediaLibraryVersion: 73,
    requiredBytesToCurrent: 0,
    advancedSchemaVersion: 49,
  });
  const upgraded = await readDatabaseSnapshot();
  await expectOlderReaderRefusesDatabase(
    100,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});

it('preserves the catalog and its index on repeated font store setup', async () => {
  const record = { key: 'mode:video', enabled: true };
  const db = await openDB(DB_NAME, 1, {
    upgrade(database, _old, _next, transaction) {
      fontLibraryMigration.migrate(database, transaction);
      void transaction.objectStore('font_library').put(record);
      fontLibraryMigration.migrate(database, transaction);
    },
  });
  try {
    expect(await db.get('font_library', record.key)).toEqual(record);
    expect([...db.transaction('font_library').store.indexNames]).toEqual([
      'retentionReferenceKeys',
    ]);
  } finally {
    db.close();
  }
});

it('retains DB101 on quota refusal or aborted font migration and fences DB101 writers after retry', async () => {
  await runAdmissionFenceLifecycle({
    sourceVersion: 101,
    sourceDomainVersions: betaV101Fixture.domainVersions,
    sourceMediaLibraryVersion: 73,
    abortedTargetVersion: 102,
    abortedMediaLibraryVersion: null,
    requiredBytesToCurrent: 0,
    advancedSchemaVersion: 49,
  });
  const upgraded = await readDatabaseSnapshot();
  expect(upgraded.contracts).toContainEqual({ domainId: 'fontLibrary', schemaVersion: 1 });
  await expectOlderReaderRefusesDatabase(
    101,
    DB_VERSION,
    CURRENT_MEDIA_LIBRARY_VERSION,
    upgraded.serialized
  );
});
