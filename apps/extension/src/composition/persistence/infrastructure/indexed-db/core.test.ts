import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPECTED_INDEXES, EXPECTED_STORES, STORE_NAME } from './core.stores.ts';

const dbMocks = vi.hoisted(() => ({
  openDB: vi.fn(),
}));

vi.mock('idb', () => ({
  openDB: dbMocks.openDB,
}));

function createStoreNames(initialStores: readonly string[]) {
  const storeNames = [...initialStores] as string[] & { contains(name: string): boolean };
  storeNames.contains = (name: string) => storeNames.includes(name);
  return storeNames;
}

function createIndexNames(initialIndexNames: readonly string[]) {
  const indexNames = [...initialIndexNames] as string[] & { contains(name: string): boolean };
  indexNames.contains = (name: string) => indexNames.includes(name);
  return indexNames;
}

function createExpectedIndexMap(overrides: Partial<Record<string, readonly string[]>> = {}) {
  const indexMap = new Map<string, string[]>();
  for (const [storeName, indexNames] of Object.entries(EXPECTED_INDEXES)) {
    indexMap.set(storeName, [...indexNames]);
  }
  for (const [storeName, indexNames] of Object.entries(overrides)) {
    if (!indexNames) {
      continue;
    }
    indexMap.set(storeName, [...indexNames]);
  }
  return indexMap;
}

function createMockDb(
  initialStores: readonly string[] = [],
  initialIndexes = new Map<string, string[]>()
) {
  const storeNames = createStoreNames(initialStores);
  const indexes = new Map(initialIndexes);

  return {
    close: vi.fn(),
    createObjectStore: vi.fn((name: string) => {
      if (!storeNames.includes(name)) {
        storeNames.push(name);
      }
      if (!indexes.has(name)) {
        indexes.set(name, []);
      }

      return {
        createIndex: vi.fn((indexName: string) => {
          indexes.get(name)?.push(indexName);
        }),
      };
    }),
    deleteObjectStore: vi.fn((name: string) => {
      const index = storeNames.indexOf(name);
      if (index >= 0) {
        storeNames.splice(index, 1);
      }
      indexes.delete(name);
    }),
    delete: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(undefined),
    objectStoreNames: storeNames,
    transaction: vi.fn((storeName: string | string[]) => {
      return {
        done: Promise.resolve(),
        objectStore: vi.fn((requestedStoreName = storeName) => {
          const name = Array.isArray(requestedStoreName)
            ? requestedStoreName[0]
            : requestedStoreName;
          return {
            delete: vi.fn().mockResolvedValue(undefined),
            get: vi.fn().mockResolvedValue(undefined),
            index: vi.fn(() => ({ count: vi.fn().mockResolvedValue(0) })),
            indexNames: createIndexNames(indexes.get(name) ?? []),
            openCursor: vi.fn().mockResolvedValue(null),
            put: vi.fn().mockResolvedValue(undefined),
          };
        }),
      };
    }),
  };
}

function createCompleteDb(indexOverrides: Partial<Record<string, readonly string[]>> = {}) {
  return createMockDb(EXPECTED_STORES, createExpectedIndexMap(indexOverrides));
}

function stubPersistentStorage() {
  vi.stubGlobal('navigator', {
    storage: {
      persist: vi.fn().mockResolvedValue(true),
    },
  });
}

async function importDbModule() {
  vi.resetModules();
  return import('./core');
}

async function verifyTerminationSubscribers() {
  stubPersistentStorage();
  const completeDb = createCompleteDb();
  dbMocks.openDB.mockResolvedValueOnce(completeDb);
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const listener = vi.fn();

  const module = await importDbModule();
  const unsubscribe = module.subscribeToDbTermination(listener);
  module.subscribeToDbTermination(() => {
    throw new Error('listener failed');
  });
  await module.initDB();

  const firstOpenOptions = dbMocks.openDB.mock.calls[0]?.[2];
  firstOpenOptions.terminated();

  expect(listener).toHaveBeenCalledWith(
    expect.objectContaining({
      dbName: 'sniptale-db',
      dbVersion: expect.any(Number),
    })
  );
  expect(warnSpy).toHaveBeenCalledWith(
    '[SharedDbCore]',
    'Database termination listener threw',
    expect.any(Error)
  );

  unsubscribe();
}

beforeEach(() => {
  vi.clearAllMocks();
  dbMocks.openDB.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shared db core persistent storage', () => {
  it('caches persistence checks and falls back to false when persistence is unavailable', async () => {
    stubPersistentStorage();

    const module = await importDbModule();
    expect(await module.requestPersistentStorageGrant()).toBe(true);
    expect(await module.requestPersistentStorageGrant()).toBe(true);
    expect(await module.ensurePersistentStorage()).toBe(true);
    expect(navigator.storage.persist).toHaveBeenCalledTimes(1);

    vi.resetModules();
    vi.stubGlobal('navigator', {});
    const withoutPersist = await import('./core');
    expect(await withoutPersist.requestPersistentStorageGrant()).toBe(false);
  });

  it('falls back to false when the persistence request rejects', async () => {
    vi.resetModules();
    vi.stubGlobal('navigator', {
      storage: {
        persist: vi.fn().mockRejectedValue(new Error('persist failed')),
      },
    });

    const module = await import('./core');
    await expect(module.requestPersistentStorageGrant()).resolves.toBe(false);
  });
});

describe('shared db core initDB cache', () => {
  it('connected viewer refuses database preparation before open', async () => {
    stubPersistentStorage();
    vi.stubGlobal('sniptaleConnectedGallery', {});
    dbMocks.openDB.mockResolvedValue(createCompleteDb());
    const module = await importDbModule();
    await expect(module.initDB()).rejects.toMatchObject({
      admission: { reason: 'connection-blocked', status: 'blocked' },
    });
    expect(await module.prepareDatabaseForRecovery()).toMatchObject({ status: 'blocked' });
    await expect(module.resetDatabaseFromRecovery()).rejects.toMatchObject({
      admission: { status: 'blocked' },
    });
    await expect(module.eraseSniptaleDatabaseForPrivacyErasure()).rejects.toMatchObject({
      admission: { status: 'blocked' },
    });
    expect(dbMocks.openDB).not.toHaveBeenCalled();
  });

  it('never starts preparation from an already-issued mutation permit', async () => {
    stubPersistentStorage();
    const module = await importDbModule();
    const { runWithPersistenceMutationPermit } = await import('../mutation-barrier');

    await expect(
      runWithPersistenceMutationPermit((permit) => module.initDB(permit))
    ).rejects.toMatchObject({
      admission: { reason: 'connection-blocked', status: 'blocked' },
    });
    expect(dbMocks.openDB).not.toHaveBeenCalled();
  });

  it('reuses the cached promise when all expected stores already exist', async () => {
    stubPersistentStorage();
    const completeDb = createCompleteDb();
    dbMocks.openDB.mockResolvedValue(completeDb);

    const module = await importDbModule();
    expect(module.capturePreparedDatabase()).toBeNull();
    expect(dbMocks.openDB).not.toHaveBeenCalled();
    const first = module.initDB();
    const second = module.initDB();

    const prepared = await first;
    expect(prepared).toBe(await second);
    await prepared.get(STORE_NAME, 'recording');
    expect(completeDb.get).toHaveBeenCalledWith(STORE_NAME, 'recording');
    expect(dbMocks.openDB).toHaveBeenCalledTimes(1);
    expect(module.capturePreparedDatabase()).toBe(await module.initDB());
  });
});

describe('shared db core initDB schema mismatch', () => {
  it('rejects initialization when required stores are missing', async () => {
    stubPersistentStorage();
    const incompleteDb = createMockDb(['recordings']);
    dbMocks.openDB.mockResolvedValueOnce(incompleteDb);

    const module = await importDbModule();
    await expect(module.initDB()).rejects.toThrow(
      'IndexedDB schema mismatch for sniptale-db: missing stores'
    );
    expect(incompleteDb.close).toHaveBeenCalledTimes(1);
    expect(dbMocks.openDB).toHaveBeenCalledTimes(1);
  });

  it('rejects initialization when required store indexes are missing', async () => {
    stubPersistentStorage();
    const incompleteIndexDb = createCompleteDb({ [STORE_NAME]: [] });
    dbMocks.openDB.mockResolvedValueOnce(incompleteIndexDb);

    const module = await importDbModule();
    await expect(module.initDB()).rejects.toThrow(
      'IndexedDB schema mismatch for sniptale-db: missing indexes recordings.createdAt'
    );
    expect(incompleteIndexDb.close).toHaveBeenCalledTimes(1);
    expect(dbMocks.openDB).toHaveBeenCalledTimes(1);
  });

  it('resets the init promise cache after a schema mismatch failure', async () => {
    stubPersistentStorage();
    const incompleteDb = createMockDb(['recordings']);
    const completeDb = createCompleteDb();
    dbMocks.openDB.mockResolvedValueOnce(incompleteDb).mockResolvedValueOnce(completeDb);

    const module = await importDbModule();
    await expect(module.initDB()).rejects.toThrow('IndexedDB schema mismatch');
    const recovered = await module.initDB();
    expect(await module.initDB()).toBe(recovered);
    expect(module.capturePreparedDatabase()).toBe(recovered);
    expect(dbMocks.openDB).toHaveBeenCalledTimes(2);
  });
});

describe('shared db core initDB recovery', () => {
  it('fails concurrent callers with one typed result when another context blocks opening', async () => {
    stubPersistentStorage();
    dbMocks.openDB.mockImplementation(
      (_name: string, _version: number, options: { blocked(): void }) => {
        options.blocked();
        return new Promise(() => undefined);
      }
    );

    const module = await importDbModule();
    const first = module.initDB();
    const second = module.initDB();

    await expect(first).rejects.toMatchObject({
      admission: { reason: 'connection-blocked', status: 'blocked' },
    });
    await expect(second).rejects.toMatchObject({
      admission: { reason: 'connection-blocked', status: 'blocked' },
    });
    expect(dbMocks.openDB).toHaveBeenCalledOnce();
  });

  it('closes a database that resolves after opening was already blocked', async () => {
    stubPersistentStorage();
    const blockedDb = createCompleteDb();
    dbMocks.openDB.mockImplementation(
      (_name: string, _version: number, options: { blocked(): void }) => {
        options.blocked();
        return Promise.resolve(blockedDb);
      }
    );

    const module = await importDbModule();

    await expect(module.initDB()).rejects.toMatchObject({
      admission: { reason: 'connection-blocked', status: 'blocked' },
    });
    await vi.waitFor(() => expect(blockedDb.close).toHaveBeenCalledOnce());
  });

  it('resets the cache after termination and failed initialization', async () => {
    stubPersistentStorage();
    const firstDb = createCompleteDb();
    const secondDb = createCompleteDb();

    dbMocks.openDB.mockResolvedValueOnce(firstDb).mockResolvedValueOnce(secondDb);

    const module = await importDbModule();
    const firstPrepared = await module.initDB();

    const firstCallOptions = dbMocks.openDB.mock.calls[0]?.[2];
    expect(module.capturePreparedDatabase()).toBe(firstPrepared);
    firstCallOptions.terminated();
    expect(module.capturePreparedDatabase()).toBeNull();
    const secondPrepared = await module.initDB();
    expect(secondPrepared).not.toBe(firstPrepared);
    expect(module.capturePreparedDatabase()).toBe(secondPrepared);
    expect(await module.initDB()).toBe(secondPrepared);
    expect(dbMocks.openDB).toHaveBeenCalledTimes(2);

    vi.resetModules();
    dbMocks.openDB.mockReset();
    dbMocks.openDB.mockRejectedValueOnce(new Error('open failed')).mockResolvedValueOnce(secondDb);

    const afterFailure = await import('./core');
    await expect(afterFailure.initDB()).rejects.toThrow('open failed');
    const afterFailurePrepared = await afterFailure.initDB();
    expect(await afterFailure.initDB()).toBe(afterFailurePrepared);
    expect(afterFailure.capturePreparedDatabase()).toBe(afterFailurePrepared);
  });

  it(
    'notifies termination subscribers and tolerates listener failures',
    verifyTerminationSubscribers
  );

  it('survives upgrade lifecycle callbacks on recreated databases', async () => {
    stubPersistentStorage();
    const firstDb = createCompleteDb();
    const secondDb = createCompleteDb();
    dbMocks.openDB.mockResolvedValueOnce(firstDb).mockResolvedValueOnce(secondDb);

    const module = await importDbModule();
    const firstPrepared = await module.initDB();

    const firstOpenOptions = dbMocks.openDB.mock.calls[0]?.[2];
    expect(module.capturePreparedDatabase()).toBe(firstPrepared);
    firstOpenOptions.blocked();
    firstOpenOptions.blocking();
    expect(firstDb.close).toHaveBeenCalledOnce();
    expect(module.capturePreparedDatabase()).toBeNull();
    firstOpenOptions.terminated();

    const secondPrepared = await module.initDB();
    expect(secondPrepared).not.toBe(firstPrepared);
    expect(module.capturePreparedDatabase()).toBe(secondPrepared);
    expect(await module.initDB()).toBe(secondPrepared);
    expect(dbMocks.openDB).toHaveBeenCalledTimes(2);
  });
});

describe('shared db core privacy erasure', () => {
  it('closes the cached connection, deletes the database, and verifies absence', async () => {
    stubPersistentStorage();
    const completeDb = createCompleteDb();
    dbMocks.openDB.mockResolvedValueOnce(completeDb);
    const request = {} as IDBOpenDBRequest;
    const deleteDatabase = vi.fn((_name: string) => {
      queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
      return request;
    });
    vi.stubGlobal('indexedDB', {
      databases: vi.fn().mockResolvedValue([]),
      deleteDatabase,
    });

    const module = await importDbModule();
    await module.initDB();
    expect(module.capturePreparedDatabase()).toBe(await module.initDB());
    await module.eraseSniptaleDatabaseForPrivacyErasure();
    expect(module.capturePreparedDatabase()).toBeNull();

    expect(completeDb.close).toHaveBeenCalled();
    expect(deleteDatabase.mock.calls.map(([name]) => name)).toEqual([
      'sniptale-db',
      'sniptale-video-db',
    ]);
    await expect(module.verifySniptaleDatabaseAbsentAfterPrivacyErasure()).resolves.toBe(true);
  });

  it('notifies deletion listeners synchronously before closing a blocking cross-tab connection', async () => {
    stubPersistentStorage();
    const events: string[] = [];
    const completeDb = createCompleteDb();
    completeDb.close.mockImplementation(() => {
      events.push('close');
    });
    dbMocks.openDB.mockResolvedValueOnce(completeDb);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const module = await importDbModule();
    const deletionListener = vi.fn(() => {
      events.push('delete');
    });
    const unsubscribedListener = vi.fn();
    const terminationListener = vi.fn();
    module.subscribeToDbDeletion(() => {
      throw new Error('deletion listener failed');
    });
    const unsubscribe = module.subscribeToDbDeletion(deletionListener);
    const unsubscribeRemoved = module.subscribeToDbDeletion(unsubscribedListener);
    const unsubscribeTermination = module.subscribeToDbTermination(terminationListener);
    unsubscribeRemoved();

    await module.initDB();
    const firstOpenOptions = dbMocks.openDB.mock.calls[0]?.[2];
    firstOpenOptions.blocking(1, null);

    expect(events).toEqual(['delete', 'close']);
    expect(deletionListener).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        dbName: 'sniptale-db',
        dbVersion: expect.any(Number),
      })
    );
    expect(unsubscribedListener).not.toHaveBeenCalled();
    expect(terminationListener).not.toHaveBeenCalled();
    expect(module.capturePreparedDatabase()).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(
      '[SharedDbCore]',
      'Database deletion listener threw',
      expect.any(Error)
    );

    unsubscribe();
    unsubscribeTermination();
    warnSpy.mockRestore();
  });

  it('keeps version upgrades and unrelated termination separate from deletion notifications', async () => {
    stubPersistentStorage();
    const firstDb = createCompleteDb();
    const secondDb = createCompleteDb();
    dbMocks.openDB.mockResolvedValueOnce(firstDb).mockResolvedValueOnce(secondDb);

    const module = await importDbModule();
    const deletionListener = vi.fn();
    const terminationListener = vi.fn();
    const unsubscribeDeletion = module.subscribeToDbDeletion(deletionListener);
    const unsubscribeTermination = module.subscribeToDbTermination(terminationListener);

    await module.initDB();
    const firstOpenOptions = dbMocks.openDB.mock.calls[0]?.[2];
    firstOpenOptions.blocking(1, 2);
    expect(firstDb.close).toHaveBeenCalledOnce();
    expect(deletionListener).not.toHaveBeenCalled();
    expect(terminationListener).not.toHaveBeenCalled();
    expect(module.capturePreparedDatabase()).toBeNull();

    await module.initDB();
    const secondOpenOptions = dbMocks.openDB.mock.calls[1]?.[2];
    secondOpenOptions.terminated();
    expect(terminationListener).toHaveBeenCalledOnce();
    expect(deletionListener).not.toHaveBeenCalled();

    unsubscribeDeletion();
    unsubscribeTermination();
  });

  it('notifies deletion listeners before same-context privacy erasure closes or deletes the DB', async () => {
    stubPersistentStorage();
    const events: string[] = [];
    const completeDb = createCompleteDb();
    completeDb.close.mockImplementation(() => {
      events.push('close');
    });
    dbMocks.openDB.mockResolvedValueOnce(completeDb);
    const deleteDatabase = vi.fn((name: string) => {
      events.push(`delete-db:${name}`);
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
      return request;
    });
    vi.stubGlobal('indexedDB', {
      databases: vi.fn().mockResolvedValue([]),
      deleteDatabase,
    });

    const module = await importDbModule();
    const unsubscribe = module.subscribeToDbDeletion(() => {
      events.push('delete-signal');
    });
    await module.initDB();
    await module.eraseSniptaleDatabaseForPrivacyErasure();

    expect(events).toEqual([
      'delete-signal',
      'close',
      'delete-db:sniptale-db',
      'delete-db:sniptale-video-db',
    ]);
    unsubscribe();
  });

  it('reports unverifiable storage APIs and detects owned databases without rejecting unnamed rows', async () => {
    const module = await importDbModule();
    vi.stubGlobal('indexedDB', undefined);
    await expect(module.verifySniptaleDatabaseAbsentAfterPrivacyErasure()).resolves.toBe(false);

    vi.stubGlobal('indexedDB', {});
    await expect(module.verifySniptaleDatabaseAbsentAfterPrivacyErasure()).resolves.toBe(false);

    vi.stubGlobal('indexedDB', {
      databases: vi
        .fn()
        .mockResolvedValueOnce([{ name: undefined }, { name: 'sniptale-db' }])
        .mockResolvedValueOnce([{ name: undefined }, { name: 'other-db' }]),
    });
    await expect(module.verifySniptaleDatabaseAbsentAfterPrivacyErasure()).resolves.toBe(false);
    await expect(module.verifySniptaleDatabaseAbsentAfterPrivacyErasure()).resolves.toBe(true);
  });
});

it('admits a new capture without scanning provenance across the existing library', async () => {
  stubPersistentStorage();
  dbMocks.openDB.mockResolvedValue(createCompleteDb());
  const module = await importDbModule();
  const maintenance = await import('./maintenance/provenance');
  const scan = vi.spyOn(maintenance, 'runProvenanceUrlMaintenance').mockResolvedValue();
  try {
    await module.initDB();
    expect(scan).not.toHaveBeenCalled();
  } finally {
    scan.mockRestore();
  }
});
