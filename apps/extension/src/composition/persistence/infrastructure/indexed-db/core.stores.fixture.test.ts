import { imageAppV54Fixture } from './fixtures/image-app-v54';
import { imageAppV55Fixture } from './fixtures/image-app-v55';
import { betaV59Fixture } from './fixtures/beta-v59';
import { betaV92Fixture } from './fixtures/beta-v92';
import { betaV93Fixture } from './fixtures/beta-v93';
import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { SUPPORTED_BETA_DATABASE_FIXTURES } from './fixtures';
import { nativeAppV47Fixture } from './fixtures/native-app-v47';
import { nativeAppV48Fixture } from './fixtures/native-app-v48';
import { DB_NAME, DB_VERSION, EXPECTED_INDEXES, EXPECTED_STORES } from './core.stores.ts';
import {
  CURRENT_SCHEMA_CONTRACTS,
  DATABASE_MIGRATIONS,
  PERSISTENCE_DOMAIN_REGISTRY,
  buildDatabaseMigrationPlan,
  parseStoredSchemaContracts,
} from './schema-contracts.ts';

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

it('admits Montage history without changing released data or other domain contracts', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 64
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 65
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, videoProjects: 14 });
  expect(DATABASE_MIGRATIONS.find((step) => step.toDatabaseVersion === 65)).toMatchObject({
    fromDatabaseVersion: 64,
    risk: 'additive',
    backupCoverage: 'none',
    domainVersions: [{ domainId: 'videoProjects', from: 13, to: 14 }],
  });
});

it('admits inline Montage history without rewriting released data or immutable files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 65
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 66
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, videoProjects: 15 });
});

it('admits known-source receipts without rewriting any released rows or object bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 25
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 26
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, assetGraph: 3 });
});

it('reserves the Quick Edit format index before the original source has a workspace store', async () => {
  const migration = DATABASE_MIGRATIONS.find((step) => step.toDatabaseVersion === 88)!;
  const quota = await migration.estimateAdditionalBytes({
    transaction() {
      throw new DOMException('Missing old workspace store', 'NotFoundError');
    },
  });
  expect(quota).toBe(64 * 1024);
  await expect(
    migration.estimateAdditionalBytes({
      transaction() {
        throw new DOMException('Storage unavailable', 'InvalidStateError');
      },
    })
  ).rejects.toMatchObject({ name: 'InvalidStateError' });
});

it('keeps every released migration aligned with its immutable source and target schemas', async () => {
  vi.stubGlobal('IDBKeyRange', { bound: (lower: string, upper: string) => ({ lower, upper }) });
  for (const migration of DATABASE_MIGRATIONS) {
    const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      (fixture) => fixture.databaseVersion === migration.fromDatabaseVersion
    )!;
    const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      (fixture) => fixture.databaseVersion === migration.toDatabaseVersion
    )!;
    const names = new Set<string>(source.stores);
    const indexes = new Map<string, Set<string>>(
      Object.entries(source.indexes).map(([name, values]) => [name, new Set(values)])
    );
    const mutateRows = vi.fn();
    const createIndex = (name: string) => (index: string) => {
      indexes.get(name)?.add(index);
    };
    const db = {
      objectStoreNames: { contains: (name: string) => names.has(name) },
      createObjectStore(name: string) {
        names.add(name);
        indexes.set(name, new Set());
        return { createIndex: createIndex(name), put: mutateRows };
      },
      deleteObjectStore(name: string) {
        names.delete(name);
        indexes.delete(name);
      },
    };
    const tx = {
      abort: vi.fn(),
      objectStore: (name: string) => ({
        createIndex: createIndex(name),
        openCursor: async () => null,
        index: () => ({ getAll: async () => [], openCursor: async () => null }),
        clear: mutateRows,
        delete: mutateRows,
        getAll: vi.fn(() => []),
        getAllKeys: async () => [],
        put: mutateRows,
      }),
    };
    expect(migration.migrate(db, tx)).toBeUndefined();
    expect(migration.validate(db, tx)).toBeUndefined();
    expect([...names].sort()).toEqual([...target.stores].sort());
    expect(
      Object.fromEntries([...indexes].map(([name, values]) => [name, [...values].sort()]))
    ).toEqual(
      Object.fromEntries(
        Object.entries(target.indexes).map(([name, values]) => [name, [...values].sort()])
      )
    );
    expect(mutateRows).not.toHaveBeenCalled();
    expect(
      await migration.estimateAdditionalBytes({
        transaction: () => ({
          store: {
            openCursor: async () => null,
            count: async () => 0,
            getAllKeys: async () => [],
            index: () => ({ count: async () => 0 }),
          },
        }),
      })
    ).toBeGreaterThanOrEqual(64 * 1024);
    expect(() =>
      migration.validate({ ...db, objectStoreNames: { contains: () => false } }, tx)
    ).toThrow();
  }
});

it('admits Gallery camera anchors without changing version 88 rows, indexes, or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 88
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 89
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 61,
    videoProjects: 19,
  });
  expect(buildDatabaseMigrationPlan(89, 88)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 88)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: [
      'video_workspaces',
      'video_workspace_history',
      'video_workspace_drafts',
      'video_projects',
      'video_project_revisions',
    ],
    domainVersions: [
      { domainId: 'mediaLibrary', from: 60, to: 61 },
      { domainId: 'videoProjects', from: 18, to: 19 },
    ],
    toDatabaseVersion: 89,
  });
});

it('admits Gallery camera split framing without changing version 89 rows, indexes, or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 89
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 90
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 62,
    videoProjects: 20,
  });
  expect(buildDatabaseMigrationPlan(90, 89)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 89)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: [
      'video_workspaces',
      'video_workspace_history',
      'video_workspace_drafts',
      'video_projects',
      'video_project_revisions',
    ],
    domainVersions: [
      { domainId: 'mediaLibrary', from: 61, to: 62 },
      { domainId: 'videoProjects', from: 19, to: 20 },
    ],
    toDatabaseVersion: 90,
  });
});

it('admits Source batch history with a metadata-only upgrade from database 90', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 90
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 91);
  expect(target).toMatchObject({
    records: source.records,
    opfsObjects: source.opfsObjects,
    stores: source.stores,
    indexes: source.indexes,
    domainVersions: { ...source.domainVersions, mediaLibrary: 63 },
  });
  expect(buildDatabaseMigrationPlan(91, 90)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 90)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 62, to: 63 }],
    toDatabaseVersion: 91,
  });
});

it('admits mixed timeline batch history with a metadata-only upgrade from database 91', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 91
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 92);
  expect(target).toMatchObject({
    records: source.records,
    opfsObjects: source.opfsObjects,
    stores: source.stores,
    indexes: source.indexes,
    domainVersions: { ...source.domainVersions, mediaLibrary: 64 },
  });
  expect(buildDatabaseMigrationPlan(92, 91)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 91)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 63, to: 64 }],
    toDatabaseVersion: 92,
  });
});

it('admits sparse trashedAt indexes across canonical Trash root stores from database 92', async () => {
  const source = betaV92Fixture;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 93);
  expect(target).toMatchObject({
    records: source.records,
    opfsObjects: source.opfsObjects,
    stores: source.stores,
    indexes: {
      ...source.indexes,
      media_library: [...source.indexes.media_library, 'trashedAt'],
      video_projects: [...source.indexes.video_projects, 'trashedAt'],
      image_workspaces: [...source.indexes.image_workspaces, 'trashedAt'],
      video_workspaces: [...source.indexes.video_workspaces, 'trashedAt'],
    },
    domainVersions: {
      ...source.domainVersions,
      mediaLibrary: 65,
      videoProjects: 21,
    },
  });
  expect(buildDatabaseMigrationPlan(93, 92)).toBeNull();
  const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 92)!;
  expect(migration).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['media_library', 'video_projects', 'image_workspaces', 'video_workspaces'],
    domainVersions: [
      { domainId: 'mediaLibrary', from: 64, to: 65 },
      { domainId: 'videoProjects', from: 20, to: 21 },
    ],
    toDatabaseVersion: 93,
  });
  await expect(
    migration.estimateAdditionalBytes({
      transaction() {
        throw new DOMException('Missing old workspace store', 'NotFoundError');
      },
    })
  ).resolves.toBe(64 * 1024);
  await expect(
    migration.estimateAdditionalBytes({
      transaction() {
        throw new DOMException('Storage unavailable', 'InvalidStateError');
      },
    })
  ).rejects.toMatchObject({ name: 'InvalidStateError' });
});

it('admits derived image workspace summary store without rewriting version 93 rows or immutable bytes', async () => {
  vi.stubGlobal('IDBKeyRange', { bound: (lower: string, upper: string) => ({ lower, upper }) });
  try {
    const source = betaV93Fixture;
    const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      (fixture) => fixture.databaseVersion === 94
    );
    expect(target).toMatchObject({
      records: { ...source.records, image_workspace_summaries: [] },
      opfsObjects: source.opfsObjects,
      indexes: {
        ...source.indexes,
        image_workspace_summaries: [],
      },
      domainVersions: {
        ...source.domainVersions,
        mediaLibrary: 66,
      },
    });
    expect(target?.stores.filter((name) => name !== 'image_workspace_summaries')).toEqual(
      source.stores
    );
    expect(buildDatabaseMigrationPlan(94, 93)).toBeNull();
    const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 93)!;
    expect(migration).toMatchObject({
      backupCoverage: 'none',
      risk: 'additive',
      stores: ['image_workspaces', 'image_workspace_summaries'],
      domainVersions: [{ domainId: 'mediaLibrary', from: 65, to: 66 }],
      toDatabaseVersion: 94,
    });
    expect(
      PERSISTENCE_DOMAIN_REGISTRY.find((domain) => domain.domainId === 'mediaLibrary')
    ).toMatchObject({
      schemaVersion: 71,
      stores: expect.arrayContaining([
        { storeName: 'image_workspace_summaries', dataClass: 'derived-rebuildable' },
      ]),
    });
    await expect(
      migration.estimateAdditionalBytes({
        transaction() {
          throw new DOMException('Missing old workspace store', 'NotFoundError');
        },
      })
    ).resolves.toBe(64 * 1024);
    const openLegacyCursor = vi.fn(async () => null);
    await expect(
      migration.estimateAdditionalBytes({
        version: 71,
        transaction: () => ({
          store: {
            openCursor: openLegacyCursor,
            index() {
              throw new DOMException('Missing retentionReferenceKeys index', 'NotFoundError');
            },
          },
        }),
      })
    ).resolves.toBe(64 * 1024);
    expect(openLegacyCursor).toHaveBeenCalledOnce();
    await expect(
      migration.estimateAdditionalBytes({
        transaction() {
          throw new DOMException('Storage unavailable', 'InvalidStateError');
        },
      })
    ).rejects.toMatchObject({ name: 'InvalidStateError' });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('admits Freeze audio placement without changing version 95 rows, indexes, or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 95
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 96
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 68 });
  expect(buildDatabaseMigrationPlan(96, 95)).toBeNull();
  expect(buildDatabaseMigrationPlan(95, 96)).toMatchObject([
    {
      risk: 'additive',
      backupCoverage: 'none',
      domainVersions: [{ domainId: 'mediaLibrary', from: 67, to: 68 }],
    },
  ]);
});

it('preserves all files and rows while admitting independent Freeze settings', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 96
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 97
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 69,
    videoProjects: 22,
  });
  expect(buildDatabaseMigrationPlan(97, 96)).toBeNull();
  expect(buildDatabaseMigrationPlan(96, 97)).toMatchObject([
    {
      risk: 'additive',
      backupCoverage: 'none',
      domainVersions: [
        { domainId: 'mediaLibrary', from: 68, to: 69 },
        { domainId: 'videoProjects', from: 21, to: 22 },
      ],
    },
  ]);
});

it('pins the complete released beta fixture to the database and domain registries', () => {
  const fixtureVersions = SUPPORTED_BETA_DATABASE_FIXTURES.map(
    ({ databaseVersion }) => databaseVersion
  );
  expect(fixtureVersions).toEqual(Array.from({ length: DB_VERSION }, (_value, index) => index + 1));
  for (const fixture of [
    ...SUPPORTED_BETA_DATABASE_FIXTURES,
    imageAppV54Fixture,
    imageAppV55Fixture,
    nativeAppV47Fixture,
    nativeAppV48Fixture,
  ]) {
    const { expectedDigest, ...digestInput } = fixture;
    const actualDigest = createHash('sha256').update(canonicalize(digestInput)).digest('hex');
    expect(actualDigest, `Database ${fixture.databaseVersion} digest ${actualDigest}`).toBe(
      expectedDigest
    );
  }
  const currentFixture = SUPPORTED_BETA_DATABASE_FIXTURES.at(-1)!;
  expect(currentFixture.databaseName).toBe(DB_NAME);
  expect(currentFixture.databaseVersion).toBe(DB_VERSION);
  expect(currentFixture.stores).toEqual(EXPECTED_STORES);
  expect(currentFixture.indexes).toEqual(EXPECTED_INDEXES);
  expect(currentFixture.domainVersions).toEqual(
    Object.fromEntries(
      PERSISTENCE_DOMAIN_REGISTRY.map(({ domainId, schemaVersion }) => [domainId, schemaVersion])
    )
  );
  expect(CURRENT_SCHEMA_CONTRACTS).toHaveLength(Object.keys(currentFixture.domainVersions).length);
  expect(DATABASE_MIGRATIONS.map(({ fromDatabaseVersion }) => fromDatabaseVersion)).toEqual(
    fixtureVersions.slice(0, -1)
  );
  const storeOwners = new Map(
    PERSISTENCE_DOMAIN_REGISTRY.flatMap(({ domainId, stores }) =>
      stores.map(({ storeName }) => [storeName, domainId] as const)
    )
  );
  for (const migration of DATABASE_MIGRATIONS) {
    const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      ({ databaseVersion }) => databaseVersion === migration.fromDatabaseVersion
    );
    const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
      ({ databaseVersion }) => databaseVersion === migration.toDatabaseVersion
    );
    expect(migration.toDatabaseVersion).toBe(migration.fromDatabaseVersion + 1);
    expect(source).toBeDefined();
    expect(target).toBeDefined();
    if (!source || !target) continue;
    const changedDomains = [
      ...new Set([...Object.keys(source.domainVersions), ...Object.keys(target.domainVersions)]),
    ]
      .filter((domainId) => source.domainVersions[domainId] !== target.domainVersions[domainId])
      .sort();
    expect(migration.domainVersions.map(({ domainId }) => domainId).sort()).toEqual(changedDomains);
    for (const change of migration.domainVersions) {
      expect(change.from).toBe(source.domainVersions[change.domainId] ?? 0);
      expect(change.to).toBe(target.domainVersions[change.domainId]);
    }
    expect(
      [...new Set(migration.stores.map((storeName) => storeOwners.get(storeName)))].sort()
    ).toEqual(changedDomains);
    if (migration.risk === 'destructive') expect(migration.backupCoverage).toBe('full');
  }
});

it('retains the source fixture data and object bytes across speech contract admission', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 4)!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 5)!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
});

it('retains released source rows and immutable bytes across watermark contract admission', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 5)!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 6)!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 5 });
});

it('retains released rows and immutable bytes across annotation contract admission', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 20
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 21
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 18 });
});

it('retains all released rows, history, recovery and immutable bytes across PCM profile admission', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 21
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 22
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 19 });
});

it('retains every released row and immutable object across bundled action-sound admission', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 22
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 23
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 20 });
});

it('admits bounded editor history without rewriting legacy roots, rows or immutable objects', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 23
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 24
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 21,
    scenarioProjects: 7,
  });
});

it('admits permanent review project metadata without rewriting legacy heads, operations, recovery or bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 28
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 29
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 24 });
});

it('retains every version 32 row and OPFS byte when admitting recording recovery', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 32
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 33
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores.filter((name) => !name.startsWith('recording_recovery_'))).toEqual(
    source.stores
  );
  expect(target.domainVersions).toEqual({ ...source.domainVersions, recordings: 3 });
});

it('retains every version 33 row and immutable byte across scenario framing admission', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 33
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 34
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, scenarioProjects: 8 });
});

it('adds private voice history without rewriting released rows media or indexes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 34
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 35
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores.filter((name) => name !== 'voice_input_history')).toEqual(source.stores);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, voiceInputHistory: 1 });
  expect(DATABASE_MIGRATIONS.find((step) => step.toDatabaseVersion === 35)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    domainVersions: [{ domainId: 'voiceInputHistory', from: 0, to: 1 }],
  });
});

it('admits independent quick projects without rewriting released sources or workspace rows', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 35
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 36
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 28 });
  expect(DATABASE_MIGRATIONS.find((step) => step.toDatabaseVersion === 36)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    domainVersions: [{ domainId: 'mediaLibrary', from: 27, to: 28 }],
  });
});

it('admits camera screen behavior without rewriting released projects, history or bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 36
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 37);
  expect(target).toBeDefined();
  expect(target?.records).toEqual(source.records);
  expect(target?.opfsObjects).toEqual(source.opfsObjects);
  expect(target?.stores).toEqual(source.stores);
  expect(target?.indexes).toEqual(source.indexes);
  expect(target?.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 29,
    videoProjects: 6,
  });
  expect(DATABASE_MIGRATIONS.find((step) => step.toDatabaseVersion === 37)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    domainVersions: [
      { domainId: 'mediaLibrary', from: 28, to: 29 },
      { domainId: 'videoProjects', from: 5, to: 6 },
    ],
  });
});

it('admits camera shadow direction without rewriting released projects, history or bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 37
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 38);
  expect(target).toBeDefined();
  expect(target?.records).toEqual(source.records);
  expect(target?.opfsObjects).toEqual(source.opfsObjects);
  expect(target?.stores).toEqual(source.stores);
  expect(target?.indexes).toEqual(source.indexes);
  expect(target?.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 30,
    videoProjects: 7,
  });
  expect(DATABASE_MIGRATIONS.find((step) => step.toDatabaseVersion === 38)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    domainVersions: [
      { domainId: 'mediaLibrary', from: 29, to: 30 },
      { domainId: 'videoProjects', from: 6, to: 7 },
    ],
  });
});

it('admits border origins and two-sided phases without rewriting released projects, history or bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 38
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 39);
  expect(target).toBeDefined();
  expect(target?.records).toEqual(source.records);
  expect(target?.opfsObjects).toEqual(source.opfsObjects);
  expect(target?.stores).toEqual(source.stores);
  expect(target?.indexes).toEqual(source.indexes);
  expect(target?.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 31,
    videoProjects: 8,
  });
  expect(DATABASE_MIGRATIONS.find((step) => step.toDatabaseVersion === 39)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    domainVersions: [
      { domainId: 'mediaLibrary', from: 30, to: 31 },
      { domainId: 'videoProjects', from: 7, to: 8 },
    ],
  });
});

it('adds empty capture and native revision stores without rewriting version 39 rows or OPFS objects', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 39
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 40
  )!;
  expect(target.records).toEqual({
    ...source.records,
    sync_capture: [],
    video_project_revisions: [],
  });
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(
    target.stores.filter((name) => name !== 'sync_capture' && name !== 'video_project_revisions')
  ).toEqual(source.stores);
  expect(target.indexes).toEqual({
    ...source.indexes,
    sync_capture: ['kind', 'rootKey', 'createdAt'],
    video_project_revisions: [],
  });
  expect(target.domainVersions).toEqual({
    ...source.domainVersions,
    syncCapture: 1,
    videoProjects: 9,
  });
  expect(
    PERSISTENCE_DOMAIN_REGISTRY.find((domain) => domain.domainId === 'videoProjects')
  ).toMatchObject({
    schemaVersion: 22,
    stores: expect.arrayContaining([
      { storeName: 'video_project_revisions', dataClass: 'durable-authority' },
    ]),
  });
  expect(PERSISTENCE_DOMAIN_REGISTRY.find((domain) => domain.domainId === 'syncCapture')).toEqual({
    domainId: 'syncCapture',
    schemaVersion: 10,
    stores: [
      { storeName: 'sync_capture', dataClass: 'durable-authority' },
      { storeName: 'sync_outbox', dataClass: 'durable-authority' },
      { storeName: 'sync_catalog_cache', dataClass: 'derived-rebuildable' },
      { storeName: 'sync_connection', dataClass: 'durable-authority' },
    ],
  });
});

it('adds an empty outgoing store without rewriting version 40 rows or immutable bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 40
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 41
  )!;
  expect(target.records).toEqual({ ...source.records, sync_outbox: [] });
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores.filter((name) => name !== 'sync_outbox')).toEqual(source.stores);
  expect(target.indexes).toEqual({ ...source.indexes, sync_outbox: [] });
  expect(target.domainVersions).toEqual({ ...source.domainVersions, syncCapture: 2 });
});

it('retains populated version 40 capture rows and profiles during outgoing admission', () => {
  const profile = {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 1,
    enabled: true,
    spaceId: 'retained',
    connectionGeneration: 3,
  };
  const capture = {
    version: 1,
    kind: 'captured-change',
    key: '["change","retained-op"]',
    createdAt: 2,
    spaceId: 'retained',
    connectionGeneration: 3,
    rootKind: 'media',
    rootId: 'source',
    rootKey: '["retained","media","source"]',
    generation: 1,
    operationId: 'retained-op',
    basis: [],
    origin: 'local-edit',
    publicationId: null,
    change: { kind: 'tombstone' },
  };
  const rows = new Map<string, unknown[]>([['sync_capture', [profile, capture]]]);
  const before = structuredClone(rows);
  const sourceAccess = vi.fn(() => {
    throw new Error('Released rows must remain untouched.');
  });
  const db = {
    objectStoreNames: { contains: (name: string) => rows.has(name) },
    createObjectStore(name: string) {
      rows.set(name, []);
      return { createIndex: sourceAccess, put: sourceAccess };
    },
    deleteObjectStore: sourceAccess,
  };
  const tx = { abort: vi.fn(), objectStore: sourceAccess };
  const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 40)!;
  expect(migration.migrate(db, tx)).toBeUndefined();
  expect(migration.validate(db, tx)).toBeUndefined();
  expect(rows.get('sync_capture')).toEqual(before.get('sync_capture'));
  expect(rows.get('sync_outbox')).toEqual([]);
  expect(sourceAccess).not.toHaveBeenCalled();
});

it('adds an empty derived catalog cache without rewriting version 41 rows or immutable bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 41
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 42
  )!;
  expect(target.records).toEqual({ ...source.records, sync_catalog_cache: [] });
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores.filter((name) => name !== 'sync_catalog_cache')).toEqual(source.stores);
  expect(target.indexes).toEqual({ ...source.indexes, sync_catalog_cache: [] });
  expect(target.domainVersions).toEqual({ ...source.domainVersions, syncCapture: 3 });
});

it('retains populated native and outgoing rows during version 41 cache admission', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 41
  )!;
  const rows = new Map<string, readonly unknown[]>(Object.entries(source.records));
  rows.set('sync_capture', [{ key: 'profile', retained: 'native profile and capture evidence' }]);
  rows.set('sync_outbox', [{ key: 'prepared', retained: 'dispatch and source evidence' }]);
  const before = structuredClone(rows);
  const sourceAccess = vi.fn(() => {
    throw new Error('Released rows must remain untouched.');
  });
  const db = {
    objectStoreNames: { contains: (name: string) => rows.has(name) },
    createObjectStore(name: string) {
      rows.set(name, []);
      return { createIndex: sourceAccess, put: sourceAccess };
    },
    deleteObjectStore: sourceAccess,
  };
  const tx = { abort: vi.fn(), objectStore: sourceAccess };
  const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 41)!;
  expect(migration.migrate(db, tx)).toBeUndefined();
  expect(migration.validate(db, tx)).toBeUndefined();
  expect(rows).toEqual(new Map([...before, ['sync_catalog_cache', []]]));
  expect(sourceAccess).not.toHaveBeenCalled();
});

it('admits queue control without changing version 42 stores, rows, history or immutable bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 42
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 43
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, syncCapture: 4 });
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 42)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    domainVersions: [{ domainId: 'syncCapture', from: 3, to: 4 }],
    stores: ['sync_capture', 'sync_outbox', 'sync_catalog_cache'],
    toDatabaseVersion: 43,
  });
});

it('adds empty connection authority without changing version 43 source rows or immutable bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 43
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 44
  )!;
  expect(target.records).toEqual({ ...source.records, sync_connection: [] });
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores.filter((name) => name !== 'sync_connection')).toEqual(source.stores);
  expect(target.indexes).toEqual({ ...source.indexes, sync_connection: [] });
  expect(target.domainVersions).toEqual({ ...source.domainVersions, syncCapture: 5 });
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 43)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    domainVersions: [{ domainId: 'syncCapture', from: 4, to: 5 }],
    stores: ['sync_connection'],
    toDatabaseVersion: 44,
  });
});

it('adds only due indexing without rewriting version 44 rows or immutable bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 44
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 45
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual({ ...source.indexes, sync_outbox: ['syncQueueDue'] });
  expect(target.domainVersions).toEqual({ ...source.domainVersions, syncCapture: 6 });
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 44)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    domainVersions: [{ domainId: 'syncCapture', from: 5, to: 6 }],
    stores: ['sync_outbox'],
    toDatabaseVersion: 45,
  });
});

it('admits native text anchors without rewriting workspaces, history, recovery or immutable bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 46
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 47
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 32 });
  expect(DATABASE_MIGRATIONS.find((step) => step.toDatabaseVersion === 47)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 31, to: 32 }],
  });
});

it('admits compact sync checkpoints without changing released rows, stores, indexes or immutable objects', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 48
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 49
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, syncCapture: 8 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(49, 48)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 48)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['sync_capture', 'sync_outbox', 'sync_connection'],
    domainVersions: [{ domainId: 'syncCapture', from: 7, to: 8 }],
    toDatabaseVersion: 49,
  });
});

it('adds shared protection without copying or rewriting version 49 credentials and source bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 49
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 50
  )!;
  expect(target.records).toEqual({ ...source.records, secret_protection: [] });
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores.filter((name) => name !== 'secret_protection')).toEqual(source.stores);
  expect(target.indexes).toEqual({ ...source.indexes, secret_protection: [] });
  expect(target.domainVersions).toEqual({ ...source.domainVersions, secretProtection: 1 });
});

it('adds only metadata indexes to version 50 while retaining every source row and object digest', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find((row) => row.databaseVersion === 50)!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((row) => row.databaseVersion === 51)!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, syncCapture: 9 });
  const captureIndexes = source.indexes['sync_capture'];
  const outboxIndexes = source.indexes['sync_outbox'];
  if (!Array.isArray(captureIndexes) || !Array.isArray(outboxIndexes))
    throw new Error('Released version 50 sync index arrays are required.');
  expect(target.indexes).toEqual({
    ...source.indexes,
    sync_capture: [...captureIndexes, 'syncCaptureScopePhase', 'syncPendingScopeDue'],
    sync_outbox: [...outboxIndexes, 'syncQueueScopeStatus'],
  });
  expect(buildDatabaseMigrationPlan(51, 50)).toBeNull();
});

afterEach(() => vi.unstubAllGlobals());

it('admits audio processing contracts without rewriting projects, history or immutable source bytes', async () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 56
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 57);
  expect(target).toBeDefined();
  expect(target?.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 35,
    videoProjects: 12,
  });
  expect(target?.records).toEqual(source.records);
  expect(target?.opfsObjects).toEqual(source.opfsObjects);
  expect(target?.stores).toEqual(source.stores);
  expect(target?.indexes).toEqual(source.indexes);
  const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 56)!;
  expect(migration.toDatabaseVersion).toBe(57);
  expect(migration.risk).toBe('additive');
  const mutate = vi.fn();
  const database = {
    objectStoreNames: { contains: (name: string) => source.stores.some((store) => store === name) },
    createObjectStore: mutate,
    deleteObjectStore: mutate,
  };
  const transaction = { objectStore: mutate, abort: mutate };
  await migration.migrate(database, transaction);
  await migration.validate(database, transaction);
  expect(mutate).not.toHaveBeenCalled();
  expect(buildDatabaseMigrationPlan(57, 56)).toBeNull();
});

it('retains validated prototype preferences in migration quota estimates and refuses malformed rows', async () => {
  const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 54)!;
  const document = { id: 'one', sha256: 'a'.repeat(64), enabled: true };
  const row = {
    format: 'sniptale-animation-catalog',
    version: 1,
    packId: 'pack',
    enabled: true,
    documents: [document],
  };
  const source = (value: unknown) => ({
    transaction: () => ({
      store: {
        openCursor: async () => ({ value, primaryKey: 'pack', continue: async () => null }),
      },
    }),
  });
  expect(await migration.estimateAdditionalBytes()).toBe(65536);
  const expected = {
    format: 'sniptale-visual-preferences',
    version: 1,
    kind: 'animation',
    packId: 'pack',
    enabled: true,
    documents: { one: { sourceSha256: document.sha256, enabled: true } },
  };
  expect(await migration.estimateAdditionalBytes(source(row))).toBe(
    65536 + new TextEncoder().encode(JSON.stringify(expected)).byteLength
  );
  const withPreferences = {
    ...row,
    documents: [{ ...document, presetPreferences: { density: 2 } }],
  };
  expect(await migration.estimateAdditionalBytes(source(withPreferences))).toBeGreaterThan(
    await migration.estimateAdditionalBytes(source(row))
  );
  const invalid: unknown[] = [
    null,
    { ...row, format: 'other' },
    { ...row, version: 2 },
    { ...row, packId: 1 },
    { ...row, packId: '../escape' },
    { ...row, enabled: 'yes' },
    { ...row, documents: null },
    { ...row, documents: [] },
    { ...row, documents: Array.from({ length: 101 }, () => document) },
    ...[
      null,
      { ...document, id: 1 },
      { ...document, id: '../escape' },
      { ...document, sha256: 1 },
      { ...document, sha256: 'invalid' },
      { ...document, enabled: 'yes' },
    ].map((item) => ({ ...row, documents: [item] })),
    { ...row, documents: [document, document] },
  ];
  for (const value of invalid)
    await expect(migration.estimateAdditionalBytes(source(value))).rejects.toThrow(
      'Invalid prototype'
    );
  expect(
    await migration.estimateAdditionalBytes({
      transaction() {
        throw new DOMException('Missing old store', 'NotFoundError');
      },
    })
  ).toBe(65536);
  await expect(
    migration.estimateAdditionalBytes({
      transaction() {
        throw new Error('Storage unavailable');
      },
    })
  ).rejects.toThrow('Storage unavailable');
});
it('refuses missing project stores before admitting the audio contract-only migration', () => {
  const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 56)!;
  const mutate = vi.fn();
  expect(() =>
    migration.validate(
      {
        objectStoreNames: { contains: () => false },
        createObjectStore: mutate,
        deleteObjectStore: mutate,
      },
      { objectStore: mutate, abort: mutate }
    )
  ).toThrow('Audio processing project stores');
  expect(mutate).not.toHaveBeenCalled();
});

it('adds freeze admission without rewriting or deleting any retained row or source object', async () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 58
  )!;
  const target = betaV59Fixture;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 37 });
  const migration = DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 58)!;
  expect(migration.toDatabaseVersion).toBe(59);
  expect(migration.risk).toBe('additive');
  expect(migration.backupCoverage).toBe('none');
  expect(await migration.estimateAdditionalBytes()).toBe(64 * 1024);
  const mutate = vi.fn(() => {
    throw new Error('Retained data must not be touched');
  });
  const database = {
    objectStoreNames: { contains: (name: string) => source.stores.some((store) => store === name) },
    createObjectStore: mutate,
    deleteObjectStore: mutate,
  };
  const transaction = { objectStore: mutate, abort: mutate };
  expect(migration.migrate(database, transaction)).toBeUndefined();
  await migration.validate(database, transaction);
  expect(mutate).not.toHaveBeenCalled();
  expect(buildDatabaseMigrationPlan(59, 58)).toBeNull();
  const { expectedDigest, ...input } = target;
  expect(createHash('sha256').update(canonicalize(input)).digest('hex')).toBe(expectedDigest);
});

it('admits retained raster documents without changing any released row, store, index or immutable object', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 59
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 60
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 38,
    scenarioProjects: 11,
  });
});

it('adds the Scenario deletion fence without changing released content or immutable bytes', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 62
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 63
  )!;
  expect(target.records).toEqual({ ...source.records, scenario_project_revisions: [] });
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores.filter((name) => name !== 'scenario_project_revisions')).toEqual(
    source.stores
  );
  expect(target.indexes).toEqual({ ...source.indexes, scenario_project_revisions: [] });
  expect(target.domainVersions).toEqual({ ...source.domainVersions, scenarioProjects: 13 });
});

it('admits editing branch unit references without changing released Scenario data or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 63
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 64
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, scenarioProjects: 14 });
});

it('admits packed Image metadata without rewriting released rows or binary resources', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 66
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 67
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 41 });
});

it('admits 1000 editor transitions without rewriting released rows or immutable resources', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 67
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 68
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({
    ...source.domainVersions,
    mediaLibrary: 42,
    videoProjects: 16,
    scenarioProjects: 15,
  });
});

it('admits independent Image raster budgets without rewriting version 68 projects or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 68
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 69
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 43 });
});

it('admits quick-edit generations without changing version 69 native rows or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 69
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 70
  )!;
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 44 });
  expect(buildDatabaseMigrationPlan(70, 69)).toBeNull();
});

it('admits source style contracts without rewriting version 72 rows, stores or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 72
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 73
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 47 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(73, 72)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 72)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 46, to: 47 }],
    toDatabaseVersion: 73,
  });
});

it('admits focus keyframe contracts without rewriting version 73 rows, stores or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 73
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 74
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 48 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(74, 73)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 73)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 47, to: 48 }],
    toDatabaseVersion: 74,
  });
});

it('admits Gallery Style settings while retaining version 74 rows, stores and files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 74
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 75
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 49 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(75, 74)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 74)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 48, to: 49 }],
    toDatabaseVersion: 75,
  });
});

it('admits Gallery 3D composition while retaining version 75 rows, stores and files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 75
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 76
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 50 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(76, 75)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 75)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 49, to: 50 }],
    toDatabaseVersion: 76,
  });
});

it('admits outgoing Zoom key motion blur while retaining version 76 rows, stores and files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 76
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 77
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 51 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(77, 76)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 76)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 50, to: 51 }],
    toDatabaseVersion: 77,
  });
});

it('admits Gallery cursor appearance while retaining version 77 rows, stores and files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 77
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 78
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 52 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(78, 77)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 77)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 51, to: 52 }],
    toDatabaseVersion: 78,
  });
});

it('admits Gallery annotation text anchors while retaining version 78 rows, stores and files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 78
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 79
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 53 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(79, 78)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 78)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 52, to: 53 }],
    toDatabaseVersion: 79,
  });
});

it('admits Gallery audio anchors while retaining version 79 rows, stores and files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 79
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 80
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 54 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(80, 79)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 79)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 53, to: 54 }],
    toDatabaseVersion: 80,
  });
});

it('admits Gallery interaction anchors while retaining version 80 rows, stores and files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 80
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 81
  )!;
  expect(target).toBeDefined();
  expect(target.records).toEqual(source.records);
  expect(target.opfsObjects).toEqual(source.opfsObjects);
  expect(target.stores).toEqual(source.stores);
  expect(target.indexes).toEqual(source.indexes);
  expect(target.domainVersions).toEqual({ ...source.domainVersions, mediaLibrary: 55 });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(81, 80)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 80)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 54, to: 55 }],
    toDatabaseVersion: 81,
  });
});

it('admits physical format 6 via contract-only 97->98 without changing v97 rows, stores, or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 97
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 98);
  expect(target).toBeDefined();
  expect(target).toMatchObject({
    records: source.records,
    opfsObjects: source.opfsObjects,
    stores: source.stores,
    indexes: source.indexes,
    domainVersions: { ...source.domainVersions, mediaLibrary: 70 },
  });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(98, 97)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 97)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 69, to: 70 }],
    toDatabaseVersion: 98,
  });
});

it('admits physical format 7 via contract-only 98->99 without changing v98 rows, stores, or files', () => {
  const source = SUPPORTED_BETA_DATABASE_FIXTURES.find(
    (fixture) => fixture.databaseVersion === 98
  )!;
  const target = SUPPORTED_BETA_DATABASE_FIXTURES.find((fixture) => fixture.databaseVersion === 99);
  expect(target).toBeDefined();
  expect(target).toMatchObject({
    records: source.records,
    opfsObjects: source.opfsObjects,
    stores: source.stores,
    indexes: source.indexes,
    domainVersions: { ...source.domainVersions, mediaLibrary: 71 },
  });
  expect(
    parseStoredSchemaContracts(
      Object.entries(source.domainVersions).map(([domainId, schemaVersion]) => ({
        domainId,
        schemaVersion,
      }))
    )
  ).toBeNull();
  expect(buildDatabaseMigrationPlan(99, 98)).toBeNull();
  expect(DATABASE_MIGRATIONS.find((step) => step.fromDatabaseVersion === 98)).toMatchObject({
    backupCoverage: 'none',
    risk: 'additive',
    stores: ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'],
    domainVersions: [{ domainId: 'mediaLibrary', from: 70, to: 71 }],
    toDatabaseVersion: 99,
  });
});
