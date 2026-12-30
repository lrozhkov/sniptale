import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_SCHEMA_CONTRACTS, type DatabaseMigrationDescriptor } from './schema-contracts';
import { DB_VERSION, EXPECTED_INDEXES, EXPECTED_STORES } from './core.stores';

const mocks = vi.hoisted(() => {
  const local = new Map<string, unknown>();
  return {
    countAssetStorageRoots: vi.fn(async () => 0),
    deletePreviewCache: vi.fn(async () => undefined),
    eraseAssetStorage: vi.fn(async () => 0),
    local,
    openDB: vi.fn(),
    previewCacheAbsent: vi.fn(async () => true),
    storageAvailable: vi.fn(() => true),
  };
});

vi.mock('idb', () => ({ openDB: mocks.openDB }));
vi.mock('../../assets/opfs-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../assets/opfs-store')>()),
  countAssetStorageRoots: mocks.countAssetStorageRoots,
  eraseAssetStorage: mocks.eraseAssetStorage,
}));
vi.mock('../../video-preview-cache/privacy-erasure', () => ({
  eraseVideoPreviewCacheForPrivacyErasure: mocks.deletePreviewCache,
  verifyVideoPreviewCacheEmptyAfterPrivacyErasure: mocks.previewCacheAbsent,
}));
vi.mock('../browser-storage/privacy-erasure', () => ({
  privacyErasureBrowserStorage: {
    local: {
      get: vi.fn(async (key: string) =>
        mocks.local.has(key) ? { [key]: mocks.local.get(key) } : {}
      ),
      isAvailable: mocks.storageAvailable,
      remove: vi.fn(async (keys: string | string[]) => {
        for (const key of Array.isArray(keys) ? keys : [keys]) mocks.local.delete(key);
      }),
      set: vi.fn(async (values: Record<string, unknown>) => {
        for (const [key, value] of Object.entries(values)) mocks.local.set(key, value);
      }),
    },
  },
}));

import {
  ALPHA_RESET_JOURNAL_KEY,
  DATABASE_BACKUP_RECEIPT_KEY,
  DATABASE_RESET_JOURNAL_KEY,
  evaluateDatabaseMigrationPlan,
  inspectDatabaseAdmission,
  runAlphaPersistenceReset,
  runRecoveryPersistenceReset,
} from './admission';

function createCurrentDatabase(
  options: {
    contracts?: unknown[];
    indexes?: Record<string, readonly string[]>;
    stores?: readonly string[];
    version?: number;
  } = {}
) {
  const stores = options.stores ?? EXPECTED_STORES;
  const objectStoreNames = [...stores] as string[] & { contains(name: string): boolean };
  objectStoreNames.contains = (name) => objectStoreNames.includes(name);
  return {
    close: vi.fn(),
    getAll: vi.fn(async () => options.contracts ?? CURRENT_SCHEMA_CONTRACTS),
    objectStoreNames,
    transaction: vi.fn((storeName: string) => ({
      store: {
        indexNames:
          options.indexes?.[storeName] ??
          EXPECTED_INDEXES[storeName as keyof typeof EXPECTED_INDEXES] ??
          [],
      },
    })),
    version: options.version ?? DB_VERSION,
  };
}

function migration(
  overrides: Partial<DatabaseMigrationDescriptor> = {}
): DatabaseMigrationDescriptor {
  return {
    backupCoverage: 'full',
    domainVersions: [{ domainId: 'recordings', from: 1, to: 2 }],
    estimateAdditionalBytes: async () => 0,
    fromDatabaseVersion: 1,
    migrate: () => undefined,
    risk: 'transforming',
    stores: ['recordings'],
    toDatabaseVersion: 2,
    validate: () => undefined,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.local.clear();
  mocks.countAssetStorageRoots.mockResolvedValue(0);
  mocks.previewCacheAbsent.mockResolvedValue(true);
  mocks.storageAvailable.mockReturnValue(true);
  vi.stubGlobal('indexedDB', {
    databases: vi.fn(async () => [{ name: 'sniptale-db', version: DB_VERSION }]),
    deleteDatabase: vi.fn(),
  });
  vi.stubGlobal('navigator', {
    storage: { estimate: vi.fn(async () => ({ quota: 100, usage: 0 })) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('database admission inspection', () => {
  it('fails closed when database enumeration is unavailable without creating a database', async () => {
    vi.stubGlobal('indexedDB', {});
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'connection-blocked',
      status: 'blocked',
    });
    expect(mocks.openDB).not.toHaveBeenCalled();

    vi.stubGlobal('indexedDB', undefined);
    await expect(inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: DB_VERSION,
      status: 'ready',
    });
  });

  it('resumes a journaled reset even after the alpha database itself was deleted', async () => {
    mocks.local.set(ALPHA_RESET_JOURNAL_KEY, { phase: 'pending', version: 1 });
    vi.stubGlobal('indexedDB', { databases: vi.fn(async () => []) });

    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'alpha-reset-required',
      status: 'blocked',
    });

    mocks.local.set(ALPHA_RESET_JOURNAL_KEY, { phase: 'complete', version: 1 });
    await expect(inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: DB_VERSION,
      status: 'ready',
    });
  });

  it('accepts the exact beta contract and closes its read-only inspection connection', async () => {
    const db = createCurrentDatabase();
    mocks.openDB.mockResolvedValue(db);

    await expect(inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: DB_VERSION,
      status: 'ready',
    });
    expect(db.close).toHaveBeenCalledOnce();
  });

  it('fails closed for alpha, future, missing stores, missing indexes, and invalid contracts', async () => {
    vi.stubGlobal('indexedDB', {
      databases: vi.fn(async () => [{ name: 'sniptale-video-db', version: 30 }]),
    });
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'alpha-reset-required',
      status: 'blocked',
    });

    vi.stubGlobal('indexedDB', {
      databases: vi.fn(async () => [
        { name: 'sniptale-db', version: DB_VERSION },
        { name: 'sniptale-video-db', version: 30 },
      ]),
    });
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'legacy-alpha-collision',
      status: 'corrupt',
    });

    vi.stubGlobal('indexedDB', {
      databases: vi.fn(async () => [{ name: 'sniptale-db', version: DB_VERSION + 1 }]),
    });
    mocks.openDB.mockResolvedValueOnce(createCurrentDatabase({ version: DB_VERSION + 1 }));
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'future-version',
      status: 'unsupported-version',
    });

    mocks.openDB.mockResolvedValueOnce(createCurrentDatabase({ stores: ['recordings'] }));
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'stores',
      status: 'corrupt',
    });

    mocks.openDB.mockResolvedValueOnce(
      createCurrentDatabase({ stores: [...EXPECTED_STORES, 'unexpected'] })
    );
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'stores',
      status: 'corrupt',
    });

    mocks.openDB.mockResolvedValueOnce(createCurrentDatabase({ indexes: { recordings: [] } }));
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'indexes',
      status: 'corrupt',
    });

    mocks.openDB.mockResolvedValueOnce(
      createCurrentDatabase({ indexes: { recordings: ['createdAt', 'unexpected'] } })
    );
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'indexes',
      status: 'corrupt',
    });

    mocks.openDB.mockResolvedValueOnce(createCurrentDatabase({ contracts: [] }));
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'domain-contracts',
      status: 'corrupt',
    });
  });
});

describe('migration admission policy', () => {
  it('requires backup coverage before a destructive migration', async () => {
    await expect(
      evaluateDatabaseMigrationPlan(1, [migration({ backupCoverage: 'none', risk: 'destructive' })])
    ).resolves.toMatchObject({ status: 'backup-required' });
  });

  it('distinguishes unknown quota from measured space and admits the exact threshold', async () => {
    const requiredBytes = 524288;
    const plan = [
      migration({
        fromDatabaseVersion: 95,
        toDatabaseVersion: 96,
        estimateAdditionalBytes: async () => requiredBytes,
      }),
    ];
    const inspect = () => evaluateDatabaseMigrationPlan(95, plan);
    const unavailable = {
      databaseVersion: 95,
      requiredBytes,
      status: 'quota-unavailable',
      targetDatabaseVersion: DB_VERSION,
    };
    vi.stubGlobal('navigator', {});
    await expect(inspect()).resolves.toEqual(unavailable);
    const estimate = vi.fn<() => Promise<StorageEstimate>>();
    vi.stubGlobal('navigator', { storage: { estimate } });
    estimate.mockRejectedValueOnce(new Error('unavailable'));
    await expect(inspect()).resolves.toEqual(unavailable);
    for (const incomplete of [
      {},
      { quota: requiredBytes },
      { usage: 0 },
      { quota: Number.NaN, usage: 0 },
      { quota: Number.POSITIVE_INFINITY, usage: 0 },
      { quota: requiredBytes, usage: Number.NaN },
      { quota: -1, usage: 0 },
      { quota: requiredBytes, usage: -1 },
    ]) {
      estimate.mockResolvedValueOnce(incomplete);
      await expect(inspect()).resolves.toEqual(unavailable);
    }

    for (const availableBytes of [0, requiredBytes - 1]) {
      estimate.mockResolvedValueOnce({
        quota: requiredBytes,
        usage: requiredBytes - availableBytes,
      });
      await expect(inspect()).resolves.toEqual({
        ...unavailable,
        availableBytes,
        status: 'insufficient-space',
      });
    }
    estimate.mockResolvedValueOnce({ quota: requiredBytes, usage: 0 });
    await expect(inspect()).resolves.toEqual({ databaseVersion: DB_VERSION, status: 'ready' });
  });

  it('admits a registered non-destructive migration after quota proof', async () => {
    await expect(evaluateDatabaseMigrationPlan(1, [migration()])).resolves.toEqual({
      databaseVersion: DB_VERSION,
      status: 'ready',
    });
  });

  it('fails closed when a migration cannot prove a finite space estimate', async () => {
    await expect(
      evaluateDatabaseMigrationPlan(1, [
        migration({ estimateAdditionalBytes: async () => Number.NaN }),
      ])
    ).resolves.toMatchObject({ reason: 'migration-path-missing', status: 'unsupported-version' });
    await expect(
      evaluateDatabaseMigrationPlan(1, [
        migration({ estimateAdditionalBytes: async () => Promise.reject(new Error('estimate')) }),
      ])
    ).resolves.toMatchObject({ reason: 'migration-path-missing', status: 'unsupported-version' });
  });
});

describe('restartable alpha reset', () => {
  it('keeps the journal after interruption and clears it only after complete verification', async () => {
    const deleteDatabase = vi.fn(() => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
      return request;
    });
    vi.stubGlobal('indexedDB', {
      databases: vi.fn(async () => []),
      deleteDatabase,
    });
    mocks.eraseAssetStorage.mockRejectedValueOnce(new Error('interrupted'));

    await expect(runAlphaPersistenceReset()).rejects.toThrow('interrupted');
    expect(mocks.local.get(ALPHA_RESET_JOURNAL_KEY)).toEqual({ phase: 'pending', version: 1 });

    await expect(runAlphaPersistenceReset()).resolves.toBeUndefined();
    expect(mocks.local.has(ALPHA_RESET_JOURNAL_KEY)).toBe(false);
    expect(deleteDatabase).toHaveBeenCalledTimes(2);
  });

  it('fails closed when journaling is unavailable or reset verification fails', async () => {
    mocks.storageAvailable.mockReturnValue(false);
    await expect(runAlphaPersistenceReset()).rejects.toMatchObject({
      admission: { reason: 'connection-blocked', status: 'blocked' },
    });

    mocks.storageAvailable.mockReturnValue(true);
    const deleteDatabase = vi.fn(() => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
      return request;
    });
    vi.stubGlobal('indexedDB', {
      databases: vi.fn(async () => [{ name: 'sniptale-video-db', version: 30 }]),
      deleteDatabase,
    });
    mocks.countAssetStorageRoots.mockResolvedValue(1);
    await expect(runAlphaPersistenceReset()).rejects.toThrow(
      'Alpha persistence reset verification failed'
    );
    expect(mocks.local.has(ALPHA_RESET_JOURNAL_KEY)).toBe(true);
  });

  it('surfaces blocked and failed database deletion without clearing the journal', async () => {
    const blocked = {} as IDBOpenDBRequest;
    vi.stubGlobal('indexedDB', {
      databases: vi.fn(async () => []),
      deleteDatabase: vi.fn(() => {
        queueMicrotask(() =>
          blocked.onblocked?.call(blocked, new Event('blocked') as IDBVersionChangeEvent)
        );
        return blocked;
      }),
    });
    await expect(runAlphaPersistenceReset()).rejects.toMatchObject({
      cause: { admission: { reason: 'connection-blocked', status: 'blocked' } },
      name: 'PersistenceResetInterruptedError',
    });

    const failed = { error: new Error('delete failed') } as IDBOpenDBRequest;
    vi.stubGlobal('indexedDB', {
      databases: vi.fn(async () => []),
      deleteDatabase: vi.fn(() => {
        queueMicrotask(() => failed.onerror?.call(failed, new Event('error')));
        return failed;
      }),
    });
    await expect(runAlphaPersistenceReset()).rejects.toThrow('delete failed');
  });
});

describe('restartable explicit recovery reset', () => {
  it('resumes after interruption and admits a fresh database only after verified cleanup', async () => {
    mocks.local.set(ALPHA_RESET_JOURNAL_KEY, { phase: 'pending', version: 1 });
    mocks.local.set(DATABASE_BACKUP_RECEIPT_KEY, { sourceVersion: 1 });
    const databaseNames: string[] = ['sniptale-db'];
    const deleteDatabase = vi.fn((name: string) => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => {
        databaseNames.splice(databaseNames.indexOf(name), 1);
        request.onsuccess?.call(request, new Event('success'));
      });
      return request;
    });
    vi.stubGlobal('indexedDB', {
      databases: vi.fn(async () => databaseNames.map((name) => ({ name, version: 1 }))),
      deleteDatabase,
    });
    mocks.eraseAssetStorage.mockRejectedValueOnce(new Error('interrupted'));

    await expect(runRecoveryPersistenceReset()).rejects.toThrow('interrupted');
    expect(mocks.local.get(DATABASE_RESET_JOURNAL_KEY)).toEqual({
      phase: 'pending',
      version: 1,
    });
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'recovery-reset-required',
      status: 'blocked',
    });

    await expect(runRecoveryPersistenceReset()).resolves.toBeUndefined();
    expect(mocks.local.has(DATABASE_RESET_JOURNAL_KEY)).toBe(false);
    expect(mocks.local.has(ALPHA_RESET_JOURNAL_KEY)).toBe(false);
    expect(mocks.local.has(DATABASE_BACKUP_RECEIPT_KEY)).toBe(false);
    await expect(inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: DB_VERSION,
      status: 'ready',
    });
    expect(deleteDatabase.mock.calls.map(([name]) => name)).toEqual([
      'sniptale-db',
      'sniptale-video-db',
      'sniptale-db',
      'sniptale-video-db',
    ]);
  });

  it('retains its journal when absence cannot be verified', async () => {
    const deleteDatabase = vi.fn(() => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
      return request;
    });
    vi.stubGlobal('indexedDB', { deleteDatabase });

    await expect(runRecoveryPersistenceReset()).rejects.toThrow(
      'Persistence reset verification failed'
    );
    expect(mocks.local.has(DATABASE_RESET_JOURNAL_KEY)).toBe(true);
  });
});

it('refuses current capture databases with a missing store index or domain contract', async () => {
  for (const omittedIndex of ['kind', 'rootKey', 'createdAt']) {
    mocks.openDB.mockResolvedValueOnce(
      createCurrentDatabase({
        indexes: {
          sync_capture: ['kind', 'rootKey', 'createdAt'].filter((name) => name !== omittedIndex),
        },
      })
    );
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'indexes',
      status: 'corrupt',
    });
  }
  for (const omittedStore of ['sync_capture', 'video_project_revisions']) {
    mocks.openDB.mockResolvedValueOnce(
      createCurrentDatabase({ stores: EXPECTED_STORES.filter((name) => name !== omittedStore) })
    );
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'stores',
      status: 'corrupt',
    });
  }
  for (const omittedDomain of ['syncCapture', 'videoProjects']) {
    mocks.openDB.mockResolvedValueOnce(
      createCurrentDatabase({
        contracts: CURRENT_SCHEMA_CONTRACTS.filter(
          (contract) => contract.domainId !== omittedDomain
        ),
      })
    );
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'domain-contracts',
      status: 'corrupt',
    });
  }
  mocks.openDB.mockResolvedValueOnce(
    createCurrentDatabase({
      contracts: CURRENT_SCHEMA_CONTRACTS.map((contract) =>
        contract.domainId === 'videoProjects' ? { ...contract, schemaVersion: 8 } : contract
      ),
    })
  );
  await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
    reason: 'domain-contracts',
    status: 'corrupt',
  });
  expect(mocks.eraseAssetStorage).not.toHaveBeenCalled();
});

it.each([
  ['sync_capture', 'syncCaptureScopePhase'],
  ['sync_capture', 'syncPendingScopeDue'],
  ['sync_outbox', 'syncQueueScopeStatus'],
] as const)(
  'refuses a current database missing summary projection %s.%s without repair',
  async (storeName, missing) => {
    const indexes = EXPECTED_INDEXES[storeName].filter((name) => name !== missing);
    mocks.openDB.mockResolvedValueOnce(
      createCurrentDatabase({ indexes: { [storeName]: indexes } })
    );
    await expect(inspectDatabaseAdmission()).resolves.toMatchObject({
      reason: 'indexes',
      status: 'corrupt',
    });
    expect(mocks.openDB).toHaveBeenCalledTimes(1);
  }
);

it('the physical version 53 reader refuses version 54 before contracts, transactions or mutation', async () => {
  vi.resetModules();
  vi.doMock('./core.stores.ts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./core.stores.ts')>()),
    DB_VERSION: 53,
  }));
  try {
    const db = createCurrentDatabase({ version: 54 });
    mocks.openDB.mockResolvedValue(db);
    const previousReader = await import('./admission');
    await expect(previousReader.inspectDatabaseAdmission()).resolves.toEqual({
      databaseVersion: 54,
      reason: 'future-version',
      status: 'unsupported-version',
      targetDatabaseVersion: 53,
    });
    expect(mocks.openDB).toHaveBeenCalledExactlyOnceWith('sniptale-db');
    expect(db.close).toHaveBeenCalledOnce();
    expect(db.getAll).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
    expect(indexedDB.deleteDatabase).not.toHaveBeenCalled();
    expect(mocks.eraseAssetStorage).not.toHaveBeenCalled();
    expect(mocks.deletePreviewCache).not.toHaveBeenCalled();
    expect(mocks.local.size).toBe(0);
  } finally {
    vi.doUnmock('./core.stores.ts');
    vi.resetModules();
  }
});
