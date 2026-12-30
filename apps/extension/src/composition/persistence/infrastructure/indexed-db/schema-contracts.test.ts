import './fake-indexed-db.test-support';
import { SUPPORTED_BETA_DATABASE_FIXTURES } from './fixtures';
import { openDB } from 'idb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DB_VERSION,
  EXPECTED_STORES,
  IMAGE_WORKSPACE_SUMMARIES_STORE,
  SCHEMA_CONTRACTS_STORE,
} from './core.stores.ts';
import { executeDatabaseUpgrade, handleDatabaseUpgrade } from './upgrade/core';
import { betaV4Fixture } from './fixtures/beta-v4';
import { betaV14Fixture } from './fixtures/beta-v14';
import { betaV16Fixture } from './fixtures/beta-v16';
import { betaV17Fixture } from './fixtures/beta-v17';
import { betaV42Fixture } from './fixtures/beta-v42';
import { betaV43Fixture } from './fixtures/beta-v43';
import {
  CURRENT_SCHEMA_CONTRACTS,
  DATABASE_MIGRATIONS,
  PERSISTENCE_DOMAIN_REGISTRY,
  buildDatabaseMigrationPlan,
  parseStoredSchemaContracts,
  type DatabaseMigrationDescriptor,
} from './schema-contracts.ts';

vi.mock('idb', () => ({
  openDB: vi.fn(async () => ({
    transaction: () => ({
      store: {
        openCursor: async () => null,
        count: async () => 0,
        getAllKeys: async () => [],
        index: () => ({ count: async () => 0 }),
      },
    }),
    close: vi.fn(),
  })),
}));

function createNativeUpgradeTransaction(put = vi.fn(), createIndex = vi.fn()) {
  return {
    abort: vi.fn(),
    objectStore: vi.fn((_name: string) => ({
      createIndex,
      openCursor: async () => null,
      index: () => ({ getAll: async () => [], openCursor: async () => null }),
      put,
      clear: vi.fn(),
      delete: vi.fn(),
      getAll: vi.fn(() => []),
      getAllKeys: async () => [],
    })),
  };
}

function createNativeUpgradeFixture(stores: readonly string[]) {
  const names = new Set<string>(stores);
  const put = vi.fn();
  const createIndex = vi.fn();
  const db = {
    objectStoreNames: { contains: (name: string) => names.has(name) },
    createObjectStore: vi.fn((name: string) => {
      names.add(name);
      return { createIndex, put };
    }),
    deleteObjectStore: vi.fn(),
  };
  return {
    names,
    put,
    createIndex,
    db,
    transaction: createNativeUpgradeTransaction(put, createIndex),
  };
}

describe('beta persistence domain registry', () => {
  it('assigns every product store to exactly one owner and keeps metadata infrastructure-owned', () => {
    const registeredStores = PERSISTENCE_DOMAIN_REGISTRY.flatMap((domain) =>
      domain.stores.map(({ storeName }) => storeName)
    );
    expect(new Set(registeredStores).size).toBe(registeredStores.length);
    expect([...registeredStores].sort()).toEqual(
      EXPECTED_STORES.filter((store) => store !== SCHEMA_CONTRACTS_STORE).sort()
    );
  });

  it('accepts the exact current contracts and rejects missing, duplicate, future, and malformed rows', () => {
    expect(parseStoredSchemaContracts(CURRENT_SCHEMA_CONTRACTS)).toEqual(CURRENT_SCHEMA_CONTRACTS);
    expect(parseStoredSchemaContracts(CURRENT_SCHEMA_CONTRACTS.slice(1))).toBeNull();
    expect(
      parseStoredSchemaContracts([
        ...CURRENT_SCHEMA_CONTRACTS.slice(1),
        CURRENT_SCHEMA_CONTRACTS[1],
      ])
    ).toBeNull();
    expect(
      parseStoredSchemaContracts(
        CURRENT_SCHEMA_CONTRACTS.map((contract, index) =>
          index === 0 ? { ...contract, schemaVersion: contract.schemaVersion + 1 } : contract
        )
      )
    ).toBeNull();
    expect(parseStoredSchemaContracts({})).toBeNull();
  });
});

describe('database migration graph', () => {
  const migration = (from: number, to: number): DatabaseMigrationDescriptor => ({
    backupCoverage: 'full',
    domainVersions: [{ domainId: 'recordings', from, to }],
    estimateAdditionalBytes: async () => 0,
    fromDatabaseVersion: from,
    migrate: () => undefined,
    risk: 'transforming',
    stores: ['recordings'],
    toDatabaseVersion: to,
    validate: () => undefined,
  });

  it('builds a contiguous direct-to-current plan and rejects gaps or downgrades', () => {
    const migrations = [migration(1, 2), migration(2, 3)];
    expect(buildDatabaseMigrationPlan(1, 3, migrations)).toEqual(migrations);
    expect(buildDatabaseMigrationPlan(2, 3, migrations)).toEqual([migrations[1]]);
    expect(buildDatabaseMigrationPlan(3, 3, migrations)).toEqual([]);
    expect(buildDatabaseMigrationPlan(3, 2, migrations)).toBeNull();
    expect(buildDatabaseMigrationPlan(1, 3, [migration(1, 2)])).toBeNull();
  });
});

it('admits source mute bindings without reading or rewriting workspace rows and rejects older contracts', () => {
  const { names, put, db, transaction } = createNativeUpgradeFixture(betaV14Fixture.stores);
  const plan = buildDatabaseMigrationPlan(14, DB_VERSION);
  expect(buildDatabaseMigrationPlan(13, DB_VERSION)?.map((step) => step.toDatabaseVersion)).toEqual(
    Array.from({ length: DB_VERSION - 13 }, (_, index) => 14 + index)
  );
  expect(plan).toHaveLength(DB_VERSION - 14);
  expect(plan?.[0]?.domainVersions).toEqual([{ domainId: 'mediaLibrary', from: 13, to: 14 }]);
  expect(plan?.[1]?.domainVersions).toEqual([{ domainId: 'mediaLibrary', from: 14, to: 15 }]);
  expect(plan?.[2]?.domainVersions).toEqual([{ domainId: 'mediaLibrary', from: 15, to: 16 }]);
  expect(plan?.[3]?.domainVersions).toEqual([{ domainId: 'mediaLibrary', from: 16, to: 17 }]);
  handleDatabaseUpgrade(db, 14, DB_VERSION, transaction);
  expect(transaction.objectStore.mock.calls).toEqual(
    expect.arrayContaining([['sync_outbox'], [SCHEMA_CONTRACTS_STORE]])
  );
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(db.createObjectStore.mock.calls).toEqual([
    ['video_workspace_history', { keyPath: ['aggregateId', 'ordinal'] }],
    ['scenario_project_history', { keyPath: ['projectId', 'revision'] }],
    ['scenario_project_units', { keyPath: ['projectId', 'unitId', 'revision'] }],
    ['recording_recovery_sessions', { keyPath: 'id' }],
    ['recording_recovery_blocks', { keyPath: ['id', 'index'] }],
    ['voice_input_history', { keyPath: 'id' }],
    ['sync_capture', { keyPath: 'key' }],
    ['video_project_revisions', { keyPath: 'projectId' }],
    ['sync_outbox', { keyPath: 'key' }],
    ['sync_catalog_cache', { keyPath: 'key' }],
    ['sync_connection', { keyPath: 'key' }],
    ['asset_residency', { keyPath: 'id' }],
    ['secret_protection', { keyPath: 'key' }],
    ['recording_cursor_trajectories', { keyPath: ['recordingId', 'trajectoryId'] }],
    ['recording_cursor_blocks', { keyPath: ['recordingId', 'trajectoryId', 'sequence'] }],
    ['recording_events', { keyPath: ['recordingId', 'eventStreamId', 'kind', 'entryId'] }],
    ['video_animation_packages', { keyPath: 'packId' }],
    ['video_visual_preferences', { keyPath: ['kind', 'packId'] }],
    ['video_gl_transition_presets', { keyPath: 'id' }],
    ['editor_vector_library', { keyPath: 'key' }],
    ['image_workspace_identities', { keyPath: 'aggregateId' }],
    ['scenario_project_revisions', { keyPath: 'projectId' }],
    ['video_review_identities', { keyPath: 'key' }],
    [IMAGE_WORKSPACE_SUMMARIES_STORE, { keyPath: 'aggregateId' }],
    ['font_library', { keyPath: 'key' }],
    ['library_folders', { keyPath: 'id' }],
    ['library_placements', { keyPath: 'key' }],
    ['library_folder_state', { keyPath: 'key' }],
  ]);
  expect(db.deleteObjectStore).not.toHaveBeenCalled();
  const olderContracts = Object.entries(betaV14Fixture.domainVersions).map(
    ([domainId, schemaVersion]) => ({ domainId, schemaVersion })
  );
  expect(parseStoredSchemaContracts(olderContracts)).toBeNull();
  expect(buildDatabaseMigrationPlan(DB_VERSION, 14)).toBeNull();
  put.mockClear();
  names.delete('video_workspace_drafts');
  expect(() => handleDatabaseUpgrade(db, 14, DB_VERSION, transaction)).toThrow('unavailable');
  expect(transaction.abort).toHaveBeenCalledOnce();
  expect(put).not.toHaveBeenCalled();
});

it('requires a complete supported upgrade chain and rejects malformed persisted domain rows', () => {
  const plan = buildDatabaseMigrationPlan(1, 3);
  expect(
    plan?.map((migration) => [migration.fromDatabaseVersion, migration.toDatabaseVersion])
  ).toEqual([
    [1, 2],
    [2, 3],
  ]);
  expect(buildDatabaseMigrationPlan(2, 3)?.[0]?.domainVersions).toEqual([
    { domainId: 'scenarioProjects', from: 1, to: 2 },
  ]);
  expect(buildDatabaseMigrationPlan(0, 3)).toBeNull();
  for (const invalid of [
    null,
    [],
    {},
    { domainId: 'unknown', schemaVersion: 1 },
    { domainId: 'scenarioProjects', schemaVersion: 0 },
    { domainId: 'scenarioProjects', schemaVersion: 1.5 },
    { domainId: 'scenarioProjects', schemaVersion: '2' },
  ]) {
    expect(parseStoredSchemaContracts([invalid, ...CURRENT_SCHEMA_CONTRACTS.slice(1)])).toBeNull();
  }
});

it('admits speech without rewriting workspace history or the durable asset graph', async () => {
  const { names, put, db, transaction } = createNativeUpgradeFixture(betaV4Fixture.stores);
  names.delete('video_workspace_drafts');
  expect(() => handleDatabaseUpgrade(db, 4, DB_VERSION, transaction)).toThrow('unavailable');
  expect(transaction.abort).toHaveBeenCalledOnce();
  expect(put).not.toHaveBeenCalled();

  names.add('video_workspace_drafts');
  handleDatabaseUpgrade(db, 4, DB_VERSION, transaction);
  expect(db.createObjectStore.mock.calls).toEqual([
    ['video_workspace_history', { keyPath: ['aggregateId', 'ordinal'] }],
    ['scenario_project_history', { keyPath: ['projectId', 'revision'] }],
    ['scenario_project_units', { keyPath: ['projectId', 'unitId', 'revision'] }],
    ['recording_recovery_sessions', { keyPath: 'id' }],
    ['recording_recovery_blocks', { keyPath: ['id', 'index'] }],
    ['voice_input_history', { keyPath: 'id' }],
    ['sync_capture', { keyPath: 'key' }],
    ['video_project_revisions', { keyPath: 'projectId' }],
    ['sync_outbox', { keyPath: 'key' }],
    ['sync_catalog_cache', { keyPath: 'key' }],
    ['sync_connection', { keyPath: 'key' }],
    ['asset_residency', { keyPath: 'id' }],
    ['secret_protection', { keyPath: 'key' }],
    ['recording_cursor_trajectories', { keyPath: ['recordingId', 'trajectoryId'] }],
    ['recording_cursor_blocks', { keyPath: ['recordingId', 'trajectoryId', 'sequence'] }],
    ['recording_events', { keyPath: ['recordingId', 'eventStreamId', 'kind', 'entryId'] }],
    ['video_animation_packages', { keyPath: 'packId' }],
    ['video_visual_preferences', { keyPath: ['kind', 'packId'] }],
    ['video_gl_transition_presets', { keyPath: 'id' }],
    ['editor_vector_library', { keyPath: 'key' }],
    ['image_workspace_identities', { keyPath: 'aggregateId' }],
    ['scenario_project_revisions', { keyPath: 'projectId' }],
    ['video_review_identities', { keyPath: 'key' }],
    [IMAGE_WORKSPACE_SUMMARIES_STORE, { keyPath: 'aggregateId' }],
    ['font_library', { keyPath: 'key' }],
    ['library_folders', { keyPath: 'id' }],
    ['library_placements', { keyPath: 'key' }],
    ['library_folder_state', { keyPath: 'key' }],
  ]);
  expect(db.deleteObjectStore).not.toHaveBeenCalled();
  expect(transaction.objectStore.mock.calls).toEqual(
    expect.arrayContaining([
      ['video_projects'],
      ['video_workspaces'],
      ['project_assets'],
      ['scenario_assets'],
      ['sync_outbox'],
      [SCHEMA_CONTRACTS_STORE],
    ])
  );
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  const plan = buildDatabaseMigrationPlan(4, DB_VERSION)!;
  expect(plan).toHaveLength(DB_VERSION - 4);
  expect(plan[0]?.domainVersions).toEqual([{ domainId: 'mediaLibrary', from: 3, to: 4 }]);
  expect(await plan[0]?.estimateAdditionalBytes()).toBe(64 * 1024);
  expect(plan[0]?.risk).toBe('additive');
  expect(buildDatabaseMigrationPlan(DB_VERSION, 4)).toBeNull();
  expect(buildDatabaseMigrationPlan(1, DB_VERSION)).toHaveLength(DB_VERSION - 1);
});

it('upgrades each retained source contract only after all required stores validate', async () => {
  vi.stubGlobal('IDBKeyRange', { bound: (lower: string, upper: string) => ({ lower, upper }) });
  for (const migration of buildDatabaseMigrationPlan(1, DB_VERSION)!) {
    const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      (fixture) => fixture.databaseVersion === migration.fromDatabaseVersion
    )!;
    const { names, createIndex, db, transaction } = createNativeUpgradeFixture(source.stores);
    expect(migration.migrate(db, transaction)).toBeUndefined();
    expect(migration.validate(db, transaction)).toBeUndefined();
    expect(await migration.estimateAdditionalBytes(await openDB('test'))).toBe(64 * 1024);
    if (migration.fromDatabaseVersion === 1) {
      expect(db.createObjectStore.mock.calls.map(([name]) => name)).toEqual([
        'video_workspaces',
        'video_workspace_drafts',
      ]);
      expect(createIndex).toHaveBeenCalledWith('updatedAt', 'updatedAt');
    } else if (migration.fromDatabaseVersion === 17)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('video_workspace_history', {
        keyPath: ['aggregateId', 'ordinal'],
      });
    else if (migration.fromDatabaseVersion === 18)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('scenario_project_history', {
        keyPath: ['projectId', 'revision'],
      });
    else if (migration.fromDatabaseVersion === 19)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('scenario_project_units', {
        keyPath: ['projectId', 'unitId', 'revision'],
      });
    else if (migration.fromDatabaseVersion === 32)
      expect(db.createObjectStore.mock.calls).toEqual([
        ['recording_recovery_sessions', { keyPath: 'id' }],
        ['recording_recovery_blocks', { keyPath: ['id', 'index'] }],
      ]);
    else if (migration.fromDatabaseVersion === 34)
      expect(db.createObjectStore.mock.calls).toEqual([['voice_input_history', { keyPath: 'id' }]]);
    else if (migration.fromDatabaseVersion === 39)
      expect(db.createObjectStore.mock.calls).toEqual([
        ['sync_capture', { keyPath: 'key' }],
        ['video_project_revisions', { keyPath: 'projectId' }],
      ]);
    else if (migration.fromDatabaseVersion === 40)
      expect(db.createObjectStore.mock.calls).toEqual([['sync_outbox', { keyPath: 'key' }]]);
    else if (migration.fromDatabaseVersion === 41)
      expect(db.createObjectStore.mock.calls).toEqual([['sync_catalog_cache', { keyPath: 'key' }]]);
    else if (migration.fromDatabaseVersion === 43)
      expect(db.createObjectStore.mock.calls).toEqual([['sync_connection', { keyPath: 'key' }]]);
    else if (migration.fromDatabaseVersion === 45)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('asset_residency', {
        keyPath: 'id',
      });
    else if (migration.fromDatabaseVersion === 49)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('secret_protection', {
        keyPath: 'key',
      });
    else if (migration.fromDatabaseVersion === 51)
      expect(db.createObjectStore.mock.calls).toEqual([
        ['recording_cursor_trajectories', { keyPath: ['recordingId', 'trajectoryId'] }],
        ['recording_cursor_blocks', { keyPath: ['recordingId', 'trajectoryId', 'sequence'] }],
      ]);
    else if (migration.fromDatabaseVersion === 52)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('recording_events', {
        keyPath: ['recordingId', 'eventStreamId', 'kind', 'entryId'],
      });
    else if (migration.toDatabaseVersion === 54)
      expect(db.createObjectStore.mock.calls).toEqual([
        ['video_animation_packages', { keyPath: 'packId' }],
      ]);
    else if (migration.toDatabaseVersion === 55)
      expect(db.createObjectStore.mock.calls).toEqual([
        ['video_visual_preferences', { keyPath: ['kind', 'packId'] }],
      ]);
    else if (migration.toDatabaseVersion === 56)
      expect(db.createObjectStore.mock.calls).toEqual([
        ['video_gl_transition_presets', { keyPath: 'id' }],
      ]);
    else if (migration.toDatabaseVersion === 61)
      expect(db.createObjectStore.mock.calls).toEqual([
        ['editor_vector_library', { keyPath: 'key' }],
      ]);
    else if (migration.toDatabaseVersion === 62)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('image_workspace_identities', {
        keyPath: 'aggregateId',
      });
    else if (migration.toDatabaseVersion === 63)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('scenario_project_revisions', {
        keyPath: 'projectId',
      });
    else if (migration.toDatabaseVersion === 71)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('video_review_identities', {
        keyPath: 'key',
      });
    else if (migration.toDatabaseVersion === 94)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith(
        IMAGE_WORKSPACE_SUMMARIES_STORE,
        {
          keyPath: 'aggregateId',
        }
      );
    else if (migration.toDatabaseVersion === 102)
      expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('font_library', {
        keyPath: 'key',
      });
    else if (migration.toDatabaseVersion === 103)
      expect(db.createObjectStore.mock.calls).toEqual([
        ['library_folders', { keyPath: 'id' }],
        ['library_placements', { keyPath: 'key' }],
        ['library_folder_state', { keyPath: 'key' }],
      ]);
    else expect(db.createObjectStore).not.toHaveBeenCalled();
    names.clear();
    expect(() => migration.validate(db, transaction)).toThrow();
    expect(db.deleteObjectStore).not.toHaveBeenCalled();
  }
});

it('advances native Montage history admission without rewriting stores', async () => {
  const plan = buildDatabaseMigrationPlan(64, 65);
  expect(plan).toHaveLength(1);
  expect(plan![0]).toMatchObject({
    fromDatabaseVersion: 64,
    toDatabaseVersion: 65,
    risk: 'additive',
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'videoProjects', from: 13, to: 14 }],
  });
  expect(await plan![0]!.estimateAdditionalBytes()).toBe(64 * 1024);
});

it('admits compact source gain without workspace migration and refuses incompatible contracts', () => {
  expect(betaV17Fixture.records).toEqual(betaV16Fixture.records);
  expect(betaV17Fixture.opfsObjects).toEqual(betaV16Fixture.opfsObjects);
  const plan = buildDatabaseMigrationPlan(16, DB_VERSION);
  expect(plan).toHaveLength(DB_VERSION - 16);
  expect(plan?.[0]?.domainVersions).toEqual([{ domainId: 'mediaLibrary', from: 15, to: 16 }]);
  const { put, db, transaction: tx } = createNativeUpgradeFixture(betaV16Fixture.stores);
  handleDatabaseUpgrade(db, 16, DB_VERSION, tx);
  expect(tx.objectStore.mock.calls).toEqual(
    expect.arrayContaining([['sync_outbox'], [SCHEMA_CONTRACTS_STORE]])
  );
  expect(put.mock.calls.map(([row]) => row)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(db.createObjectStore.mock.calls).toEqual([
    ['video_workspace_history', { keyPath: ['aggregateId', 'ordinal'] }],
    ['scenario_project_history', { keyPath: ['projectId', 'revision'] }],
    ['scenario_project_units', { keyPath: ['projectId', 'unitId', 'revision'] }],
    ['recording_recovery_sessions', { keyPath: 'id' }],
    ['recording_recovery_blocks', { keyPath: ['id', 'index'] }],
    ['voice_input_history', { keyPath: 'id' }],
    ['sync_capture', { keyPath: 'key' }],
    ['video_project_revisions', { keyPath: 'projectId' }],
    ['sync_outbox', { keyPath: 'key' }],
    ['sync_catalog_cache', { keyPath: 'key' }],
    ['sync_connection', { keyPath: 'key' }],
    ['asset_residency', { keyPath: 'id' }],
    ['secret_protection', { keyPath: 'key' }],
    ['recording_cursor_trajectories', { keyPath: ['recordingId', 'trajectoryId'] }],
    ['recording_cursor_blocks', { keyPath: ['recordingId', 'trajectoryId', 'sequence'] }],
    ['recording_events', { keyPath: ['recordingId', 'eventStreamId', 'kind', 'entryId'] }],
    ['video_animation_packages', { keyPath: 'packId' }],
    ['video_visual_preferences', { keyPath: ['kind', 'packId'] }],
    ['video_gl_transition_presets', { keyPath: 'id' }],
    ['editor_vector_library', { keyPath: 'key' }],
    ['image_workspace_identities', { keyPath: 'aggregateId' }],
    ['scenario_project_revisions', { keyPath: 'projectId' }],
    ['video_review_identities', { keyPath: 'key' }],
    [IMAGE_WORKSPACE_SUMMARIES_STORE, { keyPath: 'aggregateId' }],
    ['font_library', { keyPath: 'key' }],
    ['library_folders', { keyPath: 'id' }],
    ['library_placements', { keyPath: 'key' }],
    ['library_folder_state', { keyPath: 'key' }],
  ]);
  expect(db.deleteObjectStore).not.toHaveBeenCalled();
  expect(
    parseStoredSchemaContracts(
      Object.entries(betaV16Fixture.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(DB_VERSION, 16)).toBeNull();
});

it('annotation admission preserves rows and aborts before publishing contracts on missing storage', async () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 20
  )!;
  const { names, put, db, transaction: tx } = createNativeUpgradeFixture(source.stores);
  const plan = buildDatabaseMigrationPlan(20, DB_VERSION)!;
  expect(plan).toHaveLength(DB_VERSION - 20);
  expect(plan[0]).toMatchObject({
    risk: 'additive',
    fromDatabaseVersion: 20,
    toDatabaseVersion: 21,
    domainVersions: [{ domainId: 'mediaLibrary', from: 17, to: 18 }],
  });
  await expect(plan[0]!.estimateAdditionalBytes()).resolves.toBe(65536);
  handleDatabaseUpgrade(db, 20, DB_VERSION, tx);
  expect(db.createObjectStore.mock.calls).toEqual([
    ['recording_recovery_sessions', { keyPath: 'id' }],
    ['recording_recovery_blocks', { keyPath: ['id', 'index'] }],
    ['voice_input_history', { keyPath: 'id' }],
    ['sync_capture', { keyPath: 'key' }],
    ['video_project_revisions', { keyPath: 'projectId' }],
    ['sync_outbox', { keyPath: 'key' }],
    ['sync_catalog_cache', { keyPath: 'key' }],
    ['sync_connection', { keyPath: 'key' }],
    ['asset_residency', { keyPath: 'id' }],
    ['secret_protection', { keyPath: 'key' }],
    ['recording_cursor_trajectories', { keyPath: ['recordingId', 'trajectoryId'] }],
    ['recording_cursor_blocks', { keyPath: ['recordingId', 'trajectoryId', 'sequence'] }],
    ['recording_events', { keyPath: ['recordingId', 'eventStreamId', 'kind', 'entryId'] }],
    ['video_animation_packages', { keyPath: 'packId' }],
    ['video_visual_preferences', { keyPath: ['kind', 'packId'] }],
    ['video_gl_transition_presets', { keyPath: 'id' }],
    ['editor_vector_library', { keyPath: 'key' }],
    ['image_workspace_identities', { keyPath: 'aggregateId' }],
    ['scenario_project_revisions', { keyPath: 'projectId' }],
    ['video_review_identities', { keyPath: 'key' }],
    [IMAGE_WORKSPACE_SUMMARIES_STORE, { keyPath: 'aggregateId' }],
    ['font_library', { keyPath: 'key' }],
    ['library_folders', { keyPath: 'id' }],
    ['library_placements', { keyPath: 'key' }],
    ['library_folder_state', { keyPath: 'key' }],
  ]);
  expect(db.deleteObjectStore).not.toHaveBeenCalled();
  expect(tx.objectStore.mock.calls).toEqual(
    expect.arrayContaining([['sync_outbox'], [SCHEMA_CONTRACTS_STORE]])
  );
  expect(put.mock.calls.map(([row]) => row)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  put.mockClear();
  tx.objectStore.mockClear();
  names.delete('video_workspace_history');
  expect(() => handleDatabaseUpgrade(db, 20, DB_VERSION, tx)).toThrow('Annotation effect');
  expect(tx.abort).toHaveBeenCalledOnce();
  expect(tx.objectStore).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
});

it('admits interaction authoring and rhythm without rewriting released media or document rows', async () => {
  const step = DATABASE_MIGRATIONS.find((migration) => migration.fromDatabaseVersion === 26);
  expect(step).toBeDefined();
  if (!step) return;
  const released = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 26
  )!;
  const names = new Set<string>(released.stores);
  const mutateRows = vi.fn();
  const db = {
    objectStoreNames: { contains: (name: string) => names.has(name) },
    createObjectStore: vi.fn(() => ({ createIndex: vi.fn(), put: mutateRows })),
    deleteObjectStore: vi.fn(),
  };
  const transaction = {
    abort: vi.fn(),
    objectStore: vi.fn(() => ({
      put: mutateRows,
      clear: mutateRows,
      delete: mutateRows,
      getAll: vi.fn(),
    })),
  };
  expect(step.risk).toBe('additive');
  expect(step.migrate(db, transaction)).toBeUndefined();
  expect(step.validate(db, transaction)).toBeUndefined();
  expect(transaction.objectStore).not.toHaveBeenCalled();
  expect(mutateRows).not.toHaveBeenCalled();
  expect(await step.estimateAdditionalBytes()).toBeGreaterThanOrEqual(64 * 1024);
  expect(step.domainVersions.map(({ domainId }) => domainId).sort()).toEqual([
    'mediaLibrary',
    'recordings',
    'videoProjects',
  ]);
  const olderContracts = Object.entries(released.domainVersions).map(
    ([domainId, schemaVersion]) => ({ domainId, schemaVersion })
  );
  expect(parseStoredSchemaContracts(olderContracts)).toBeNull();
  names.delete('recording_telemetry');
  expect(() => step.validate(db, transaction)).toThrow('unavailable');
});

it.each([
  [21, 'PCM speech workspace stores are unavailable.'],
  [22, 'Action audio workspace stores are unavailable.'],
  [28, 'Review project metadata stores are unavailable.'],
  [29, 'Source crop workspace stores are unavailable.'],
  [30, 'Workspace color stores are unavailable.'],
  [31, 'Track control stores are unavailable.'],
  [35, 'Quick project stores are unavailable.'],
  [36, 'Camera project stores are unavailable.'],
  [37, 'Camera project stores are unavailable.'],
  [38, 'Camera project stores are unavailable.'],
  [102, 'Library folder indexes are unavailable.'],
] as const)(
  'preserves released migration %i admission and its exact missing-store diagnostic',
  (from, diagnostic) => {
    const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === from)!;
    const names = new Set<string>(migration.stores);
    const db = {
      objectStoreNames: { contains: (name: string) => names.has(name) },
      createObjectStore: vi.fn(() => ({ createIndex: vi.fn(), put: vi.fn() })),
      deleteObjectStore: vi.fn(),
    };
    const transaction = {
      abort: vi.fn(),
      objectStore: vi.fn(),
    };
    expect(migration.toDatabaseVersion).toBe(from + 1);
    expect(migration.risk).toBe('additive');
    expect(migration.backupCoverage).toBe('none');
    expect(migration.validate(db, transaction)).toBeUndefined();
    for (const name of migration.stores) {
      names.delete(name);
      transaction.abort.mockClear();
      expect(() => migration.validate(db, transaction)).toThrow(new Error(diagnostic));
      expect(() => executeDatabaseUpgrade(db, from, from + 1, transaction, [migration])).toThrow(
        new Error(diagnostic)
      );
      expect(transaction.abort).toHaveBeenCalledOnce();
      expect(transaction.objectStore).not.toHaveBeenCalled();
      expect(db.createObjectStore).not.toHaveBeenCalled();
      expect(db.deleteObjectStore).not.toHaveBeenCalled();
      names.add(name);
    }
    expect(migration.validate(db, transaction)).toBeUndefined();
  }
);

it('publishes queue control contracts without reading or rewriting version 42 native data', () => {
  const names = new Set<string>(betaV42Fixture.stores);
  const nativeRows = new Map<string, readonly unknown[]>(Object.entries(betaV42Fixture.records));
  nativeRows.set('sync_capture', [{ key: 'profile', retained: 'capture profile and intent' }]);
  nativeRows.set('sync_outbox', [
    { key: 'prepared', retained: 'preparation bytes and source claims' },
    { key: 'attempt', retained: 'attempts and checked-file evidence' },
  ]);
  nativeRows.set('sync_catalog_cache', [{ key: 'catalog', retained: 'advisory evidence' }]);
  const before = structuredClone(nativeRows);
  const put = vi.fn();
  const sourceAccess = vi.fn(() => {
    throw new Error('Released native data must remain untouched.');
  });
  const db = {
    objectStoreNames: { contains: (name: string) => names.has(name) },
    createObjectStore: sourceAccess,
    deleteObjectStore: sourceAccess,
  };
  const tx = {
    abort: vi.fn(),
    objectStore: vi.fn((name: string) => {
      if (name !== SCHEMA_CONTRACTS_STORE) return sourceAccess();
      return { put, getAll: sourceAccess, clear: sourceAccess, delete: sourceAccess };
    }),
  };
  const plan = buildDatabaseMigrationPlan(42, 43)!;
  expect(plan).toHaveLength(1);
  expect(plan[0]?.domainVersions).toEqual([{ domainId: 'syncCapture', from: 3, to: 4 }]);
  handleDatabaseUpgrade(db, 42, 43, tx);
  expect(tx.abort).not.toHaveBeenCalled();
  expect(tx.objectStore.mock.calls).toEqual([[SCHEMA_CONTRACTS_STORE]]);
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(nativeRows).toEqual(before);
  expect([...names]).toEqual(betaV42Fixture.stores);
  expect(sourceAccess).not.toHaveBeenCalled();
  expect(
    parseStoredSchemaContracts(
      Object.entries(betaV42Fixture.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(DB_VERSION, 42)).toBeNull();
});

it.each(['sync_capture', 'sync_outbox', 'sync_catalog_cache'])(
  'aborts queue admission without publishing contracts when %s is missing and permits retry',
  (missingStore) => {
    const names = new Set<string>(betaV42Fixture.stores);
    names.delete(missingStore);
    const put = vi.fn();
    const sourceAccess = vi.fn(() => {
      throw new Error('Queue admission must not change native stores.');
    });
    const db = {
      objectStoreNames: { contains: (name: string) => names.has(name) },
      createObjectStore: sourceAccess,
      deleteObjectStore: sourceAccess,
    };
    const failedTx = createNativeUpgradeTransaction(put);
    expect(() => handleDatabaseUpgrade(db, 42, 43, failedTx)).toThrow(
      'Sync queue control stores are unavailable.'
    );
    expect(failedTx.abort).toHaveBeenCalledOnce();
    expect(failedTx.objectStore).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    names.add(missingStore);
    const retryTx = createNativeUpgradeTransaction(put);
    handleDatabaseUpgrade(db, 42, 43, retryTx);
    expect(retryTx.abort).not.toHaveBeenCalled();
    expect(retryTx.objectStore.mock.calls).toEqual([[SCHEMA_CONTRACTS_STORE]]);
    expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
    expect(sourceAccess).not.toHaveBeenCalled();
  }
);

it('creates the complete fresh schema with empty unindexed connection authority', () => {
  const names: string[] = [];
  const put = vi.fn();
  const connectionIndex = vi.fn();
  const connectionPut = vi.fn();
  const db = {
    objectStoreNames: { contains: (name: string) => names.includes(name) },
    createObjectStore: vi.fn((name: string) => {
      names.push(name);
      return {
        createIndex: name === 'sync_connection' ? connectionIndex : vi.fn(),
        put: name === 'sync_connection' ? connectionPut : put,
      };
    }),
    deleteObjectStore: vi.fn(),
  };
  const tx = { abort: vi.fn(), objectStore: vi.fn() };
  handleDatabaseUpgrade(db, 0, DB_VERSION, tx);
  expect([...names].sort()).toEqual([...EXPECTED_STORES].sort());
  expect(names).toHaveLength(58);
  expect(db.createObjectStore).toHaveBeenCalledWith('library_folders', { keyPath: 'id' });
  expect(db.createObjectStore).toHaveBeenCalledWith('library_placements', { keyPath: 'key' });
  expect(db.createObjectStore).toHaveBeenCalledWith('library_folder_state', { keyPath: 'key' });
  expect(db.createObjectStore).toHaveBeenCalledWith('sync_connection', { keyPath: 'key' });
  expect(db.createObjectStore).toHaveBeenCalledWith('secret_protection', { keyPath: 'key' });
  expect(connectionIndex).not.toHaveBeenCalled();
  expect(connectionPut).not.toHaveBeenCalled();
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(tx.objectStore).not.toHaveBeenCalled();
  expect(tx.abort).not.toHaveBeenCalled();
});

it('adds connection authority without reading or rewriting populated version 43 native data', () => {
  const names = new Set<string>(betaV43Fixture.stores);
  const nativeRows = new Map<string, readonly unknown[]>(Object.entries(betaV43Fixture.records));
  nativeRows.set('sync_capture', [{ key: 'profile', enabled: true, connectionGeneration: 7 }]);
  nativeRows.set('sync_outbox', [
    { key: 'prepared', retained: 'source claims and immutable bytes' },
    { key: 'queue', retained: 'legacy run without auth identity' },
    { key: 'attempt', retained: 'attempt and receipt evidence' },
  ]);
  nativeRows.set('sync_catalog_cache', [{ key: 'catalog', retained: 'advisory evidence' }]);
  const before = structuredClone(nativeRows);
  const put = vi.fn();
  const sourceAccess = vi.fn(() => {
    throw new Error('Released native data must remain untouched.');
  });
  const db = {
    objectStoreNames: { contains: (name: string) => names.has(name) },
    createObjectStore: vi.fn((name: string) => {
      names.add(name);
      nativeRows.set(name, []);
      return { createIndex: sourceAccess, put: sourceAccess };
    }),
    deleteObjectStore: sourceAccess,
  };
  const tx = {
    abort: vi.fn(),
    objectStore: vi.fn((name: string) => {
      if (name !== SCHEMA_CONTRACTS_STORE) return sourceAccess();
      return { put, getAll: sourceAccess, clear: sourceAccess, delete: sourceAccess };
    }),
  };
  expect(buildDatabaseMigrationPlan(43, 44)).toHaveLength(1);
  handleDatabaseUpgrade(db, 43, 44, tx);
  expect(db.createObjectStore).toHaveBeenCalledExactlyOnceWith('sync_connection', {
    keyPath: 'key',
  });
  expect(nativeRows).toEqual(new Map([...before, ['sync_connection', []]]));
  expect(tx.objectStore.mock.calls).toEqual([[SCHEMA_CONTRACTS_STORE]]);
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(tx.abort).not.toHaveBeenCalled();
  expect(sourceAccess).not.toHaveBeenCalled();
  expect(
    parseStoredSchemaContracts(
      Object.entries(betaV43Fixture.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(DB_VERSION, 43)).toBeNull();
});

it.each(['sync_capture', 'sync_outbox', 'sync_catalog_cache', 'sync_connection'])(
  'aborts connection admission before publishing contracts when %s is unavailable and permits retry',
  (missingStore) => {
    const names = new Set<string>(betaV43Fixture.stores);
    names.delete(missingStore);
    const put = vi.fn();
    const sourceAccess = vi.fn(() => {
      throw new Error('Connection admission must not access native rows.');
    });
    let creationInterrupted = missingStore === 'sync_connection';
    const db = {
      objectStoreNames: { contains: (name: string) => names.has(name) },
      createObjectStore: vi.fn((name: string) => {
        if (!creationInterrupted) names.add(name);
        return { createIndex: sourceAccess, put: sourceAccess };
      }),
      deleteObjectStore: sourceAccess,
    };
    const failedTx = createNativeUpgradeTransaction(put);
    expect(() => handleDatabaseUpgrade(db, 43, 44, failedTx)).toThrow(
      'Sync connection stores are unavailable.'
    );
    expect(failedTx.abort).toHaveBeenCalledOnce();
    expect(failedTx.objectStore).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    // IndexedDB abort rolls back the new store before the next upgrade attempt.
    names.delete('sync_connection');
    if (missingStore !== 'sync_connection') names.add(missingStore);
    creationInterrupted = false;
    const retryTx = createNativeUpgradeTransaction(put);
    handleDatabaseUpgrade(db, 43, 44, retryTx);
    expect(retryTx.abort).not.toHaveBeenCalled();
    expect(retryTx.objectStore.mock.calls).toEqual([[SCHEMA_CONTRACTS_STORE]]);
    expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
    expect(sourceAccess).not.toHaveBeenCalled();
  }
);

it('adds the exact nonunique due index synchronously without reading or backfilling version 44 rows', () => {
  const createIndex = vi.fn();
  const sourceAccess = vi.fn(() => {
    throw new Error('Due indexing must not read or change source rows.');
  });
  const put = vi.fn();
  const db = {
    objectStoreNames: {
      contains: (name: string) => EXPECTED_STORES.some((store) => store === name),
    },
    createObjectStore: sourceAccess,
    deleteObjectStore: sourceAccess,
  };
  const tx = {
    abort: vi.fn(),
    objectStore: vi.fn((name: string) => ({
      createIndex,
      put: name === SCHEMA_CONTRACTS_STORE ? put : sourceAccess,
      clear: sourceAccess,
      delete: sourceAccess,
      getAll: sourceAccess,
    })),
  };
  expect(handleDatabaseUpgrade(db, 44, 45, tx)).toBeUndefined();
  expect(tx.objectStore.mock.calls).toEqual(
    expect.arrayContaining([['sync_outbox'], [SCHEMA_CONTRACTS_STORE]])
  );
  expect(createIndex).toHaveBeenCalledExactlyOnceWith(
    'syncQueueDue',
    [
      'spaceId',
      'connectionGeneration',
      'profileCreatedAt',
      'authorization.incarnation',
      'nextDueAt',
      'key',
    ],
    { unique: false }
  );
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(sourceAccess).not.toHaveBeenCalled();
  expect(tx.abort).not.toHaveBeenCalled();
});

it('aborts due index creation failure before publishing contracts and permits a fresh upgrade attempt', () => {
  const createIndex = vi.fn(() => {
    throw new Error('Interrupted due index creation');
  });
  const put = vi.fn();
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: vi.fn(() => ({ createIndex, put })),
    deleteObjectStore: vi.fn(),
  };
  const tx = createNativeUpgradeTransaction(put, createIndex);
  expect(() => handleDatabaseUpgrade(db, 44, 45, tx)).toThrow('Interrupted due index creation');
  expect(tx.abort).toHaveBeenCalledOnce();
  expect(put).not.toHaveBeenCalled();
  expect(tx.objectStore.mock.calls).toEqual([['sync_outbox']]);
  const retryIndex = vi.fn();
  const retryTx = createNativeUpgradeTransaction(put, retryIndex);
  handleDatabaseUpgrade(db, 44, 45, retryTx);
  expect(retryIndex).toHaveBeenCalledOnce();
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(retryTx.abort).not.toHaveBeenCalled();
  expect(db.createObjectStore).not.toHaveBeenCalled();
  expect(db.deleteObjectStore).not.toHaveBeenCalled();
});

it('creates the same exact nonunique due index for a fresh database', () => {
  const dueIndex = vi.fn();
  const put = vi.fn();
  const db = {
    objectStoreNames: { contains: () => false },
    createObjectStore: vi.fn((name: string) => ({
      createIndex: name === 'sync_outbox' ? dueIndex : vi.fn(),
      put,
    })),
    deleteObjectStore: vi.fn(),
  };
  const tx = { abort: vi.fn(), objectStore: vi.fn() };
  handleDatabaseUpgrade(db, 0, DB_VERSION, tx);
  expect(dueIndex).toHaveBeenCalledTimes(2);
  expect(dueIndex).toHaveBeenCalledWith(
    'syncQueueDue',
    [
      'spaceId',
      'connectionGeneration',
      'profileCreatedAt',
      'authorization.incarnation',
      'nextDueAt',
      'key',
    ],
    { unique: false }
  );
  expect(tx.objectStore).not.toHaveBeenCalled();
});

afterEach(() => vi.unstubAllGlobals());

it('admits inline Montage history additively and fences older writers', async () => {
  const plan = buildDatabaseMigrationPlan(65, 66);
  expect(plan).toHaveLength(1);
  expect(plan![0]).toMatchObject({
    fromDatabaseVersion: 65,
    toDatabaseVersion: 66,
    risk: 'additive',
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'videoProjects', from: 14, to: 15 }],
  });
  expect(await plan![0]!.estimateAdditionalBytes()).toBe(64 * 1024);
  expect(buildDatabaseMigrationPlan(66, 65)).toBeNull();
});

it('admits packed Image history additively and fences older writers', async () => {
  const plan = buildDatabaseMigrationPlan(66, 67);
  expect(plan).toHaveLength(1);
  expect(plan![0]).toMatchObject({
    fromDatabaseVersion: 66,
    toDatabaseVersion: 67,
    risk: 'additive',
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'mediaLibrary', from: 40, to: 41 }],
  });
  expect(await plan![0]!.estimateAdditionalBytes()).toBe(64 * 1024);
  expect(buildDatabaseMigrationPlan(67, 66)).toBeNull();
});

it('fences older writers before they can truncate 1000-action editor history', async () => {
  const plan = buildDatabaseMigrationPlan(67, 68);
  expect(plan).toHaveLength(1);
  expect(plan![0]).toMatchObject({
    fromDatabaseVersion: 67,
    toDatabaseVersion: 68,
    risk: 'additive',
    backupCoverage: 'none',
    domainVersions: [
      { domainId: 'mediaLibrary', from: 41, to: 42 },
      { domainId: 'videoProjects', from: 15, to: 16 },
      { domainId: 'scenarioProjects', from: 14, to: 15 },
    ],
  });
  expect(await plan![0]!.estimateAdditionalBytes()).toBe(64 * 1024);
  expect(buildDatabaseMigrationPlan(68, 67)).toBeNull();
});

it('fences older mixed-budget Image writers before admitting separate raster history', async () => {
  const plan = buildDatabaseMigrationPlan(68, 69);
  expect(plan).toHaveLength(1);
  expect(plan![0]).toMatchObject({
    fromDatabaseVersion: 68,
    toDatabaseVersion: 69,
    risk: 'additive',
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'mediaLibrary', from: 42, to: 43 }],
  });
  expect(await plan![0]!.estimateAdditionalBytes()).toBe(64 * 1024);
  expect(buildDatabaseMigrationPlan(69, 68)).toBeNull();
});

it('admits physical format 6 via contract-only 97->98 without rewriting rows and refuses old binary', async () => {
  expect(DB_VERSION).toBeGreaterThanOrEqual(98);
  const plan = buildDatabaseMigrationPlan(97, 98);
  expect(plan).toHaveLength(1);
  expect(plan![0]).toMatchObject({
    fromDatabaseVersion: 97,
    toDatabaseVersion: 98,
    risk: 'additive',
    backupCoverage: 'none',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 69, to: 70 }],
  });
  expect(await plan![0]!.estimateAdditionalBytes()).toBe(64 * 1024);
  expect(buildDatabaseMigrationPlan(98, 97)).toBeNull();

  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 97
  )!;
  const names = new Set<string>(source.stores);
  const nativeRows = new Map<string, readonly unknown[]>(Object.entries(source.records));
  nativeRows.set('video_workspaces', [{ aggregateId: 'legacy-f5', formatVersion: 5 }]);
  nativeRows.set('video_workspace_history', [{ aggregateId: 'legacy-f5', ordinal: 0 }]);
  nativeRows.set('video_workspace_drafts', [{ aggregateId: 'legacy-f5', revision: 1 }]);
  const before = structuredClone(nativeRows);
  const put = vi.fn();
  const sourceAccess = vi.fn(() => {
    throw new Error('Contract-only 97->98 must not read, rewrite, or delete existing rows.');
  });
  const db = {
    objectStoreNames: { contains: (name: string) => names.has(name) },
    createObjectStore: sourceAccess,
    deleteObjectStore: sourceAccess,
  };
  const tx = {
    abort: vi.fn(),
    objectStore: vi.fn((name: string) => {
      if (name !== SCHEMA_CONTRACTS_STORE) return sourceAccess();
      return { put, getAll: sourceAccess, clear: sourceAccess, delete: sourceAccess };
    }),
  };
  handleDatabaseUpgrade(db, 97, 98, tx);
  expect(tx.abort).not.toHaveBeenCalled();
  expect(tx.objectStore.mock.calls).toEqual([[SCHEMA_CONTRACTS_STORE]]);
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(nativeRows).toEqual(before);
  expect(sourceAccess).not.toHaveBeenCalled();

  const oldContracts = Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
    domainId,
    schemaVersion,
  }));
  expect(parseStoredSchemaContracts(oldContracts)).toBeNull();
});

it.each(['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'])(
  'aborts 97->98 format 6 admission when %s is missing and permits retry',
  (missingStore) => {
    const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      (fixture) => fixture.databaseVersion === 97
    )!;
    const names = new Set<string>(source.stores);
    names.delete(missingStore);
    const put = vi.fn();
    const sourceAccess = vi.fn(() => {
      throw new Error('Contract-only 97->98 must not modify stores or rows.');
    });
    const db = {
      objectStoreNames: { contains: (name: string) => names.has(name) },
      createObjectStore: sourceAccess,
      deleteObjectStore: sourceAccess,
    };
    const failedTx = createNativeUpgradeTransaction(put);
    expect(() => handleDatabaseUpgrade(db, 97, 98, failedTx)).toThrow('unavailable');
    expect(failedTx.abort).toHaveBeenCalledOnce();
    expect(failedTx.objectStore).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();

    names.add(missingStore);
    const retryTx = createNativeUpgradeTransaction(put);
    handleDatabaseUpgrade(db, 97, 98, retryTx);
    expect(retryTx.abort).not.toHaveBeenCalled();
    expect(retryTx.objectStore.mock.calls).toEqual([[SCHEMA_CONTRACTS_STORE]]);
    expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
    expect(sourceAccess).not.toHaveBeenCalled();
  }
);

it('admits format 7 via 98->99 without rewriting format 6 and refuses old binary', async () => {
  expect(DB_VERSION).toBe(103);
  const plan = buildDatabaseMigrationPlan(98, 99);
  expect(plan).toHaveLength(1);
  expect(plan![0]).toMatchObject({
    fromDatabaseVersion: 98,
    toDatabaseVersion: 99,
    risk: 'additive',
    backupCoverage: 'none',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 70, to: 71 }],
  });
  expect(await plan![0]!.estimateAdditionalBytes()).toBe(64 * 1024);
  expect(buildDatabaseMigrationPlan(99, 98)).toBeNull();

  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 98
  )!;
  const names = new Set<string>(source.stores);
  const nativeRows = new Map<string, readonly unknown[]>(Object.entries(source.records));
  nativeRows.set('video_workspaces', [{ aggregateId: 'legacy-f6', formatVersion: 6 }]);
  nativeRows.set('video_workspace_history', [
    { aggregateId: 'legacy-f6', ordinal: -1 },
    { aggregateId: 'legacy-f6', ordinal: 0, effectSnapshots: [] },
  ]);
  nativeRows.set('video_workspace_drafts', [{ aggregateId: 'legacy-f6', revision: 1 }]);
  const before = structuredClone(nativeRows);
  const put = vi.fn();
  const sourceAccess = vi.fn(() => {
    throw new Error('Contract-only 98->99 must not read, rewrite, or delete existing rows.');
  });
  const db = {
    objectStoreNames: { contains: (name: string) => names.has(name) },
    createObjectStore: sourceAccess,
    deleteObjectStore: sourceAccess,
  };
  const tx = {
    abort: vi.fn(),
    objectStore: vi.fn((name: string) => {
      if (name !== SCHEMA_CONTRACTS_STORE) return sourceAccess();
      return { put, getAll: sourceAccess, clear: sourceAccess, delete: sourceAccess };
    }),
  };
  handleDatabaseUpgrade(db, 98, 99, tx);
  expect(tx.abort).not.toHaveBeenCalled();
  expect(tx.objectStore.mock.calls).toEqual([[SCHEMA_CONTRACTS_STORE]]);
  expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
  expect(nativeRows).toEqual(before);
  expect(sourceAccess).not.toHaveBeenCalled();

  const oldContracts = Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
    domainId,
    schemaVersion,
  }));
  expect(parseStoredSchemaContracts(oldContracts)).toBeNull();
});

it.each(['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'])(
  'aborts 98->99 format 7 admission when %s is missing and permits retry',
  (missingStore) => {
    const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      (fixture) => fixture.databaseVersion === 98
    )!;
    const names = new Set<string>(source.stores);
    names.delete(missingStore);
    const put = vi.fn();
    const sourceAccess = vi.fn(() => {
      throw new Error('Contract-only 98->99 must not modify stores or rows.');
    });
    const db = {
      objectStoreNames: { contains: (name: string) => names.has(name) },
      createObjectStore: sourceAccess,
      deleteObjectStore: sourceAccess,
    };
    const failedTx = createNativeUpgradeTransaction(put);
    expect(() => handleDatabaseUpgrade(db, 98, 99, failedTx)).toThrow('unavailable');
    expect(failedTx.abort).toHaveBeenCalledOnce();
    expect(failedTx.objectStore).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();

    names.add(missingStore);
    const retryTx = createNativeUpgradeTransaction(put);
    handleDatabaseUpgrade(db, 98, 99, retryTx);
    expect(retryTx.abort).not.toHaveBeenCalled();
    expect(retryTx.objectStore.mock.calls).toEqual([[SCHEMA_CONTRACTS_STORE]]);
    expect(put.mock.calls.map(([value]) => value)).toEqual(CURRENT_SCHEMA_CONTRACTS);
    expect(sourceAccess).not.toHaveBeenCalled();
  }
);

it('admits timeline insertion history and fences older writers', () => {
  expect(DB_VERSION).toBe(103);
  expect(buildDatabaseMigrationPlan(99, 100)).toMatchObject([
    {
      risk: 'additive',
      domainVersions: [{ domainId: 'mediaLibrary', from: 71, to: 72 }],
      stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    },
  ]);
  expect(buildDatabaseMigrationPlan(100, 99)).toBeNull();
});

it('admits Review sequence rows and refuses a downgrade to the single-source writer', () => {
  expect(buildDatabaseMigrationPlan(100, 101)).toMatchObject([
    {
      risk: 'additive',
      domainVersions: [{ domainId: 'mediaLibrary', from: 72, to: 73 }],
      stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    },
  ]);
  expect(buildDatabaseMigrationPlan(101, 100)).toBeNull();
});
