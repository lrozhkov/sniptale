import { withIndexedRowProjections } from './indexed-row-projections';
import { runStorageStartupPhase } from '../startup-diagnostics';
import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb';
import { createLazyDefaultOwner } from '@sniptale/foundation/default-owner';
import { createLogger } from '@sniptale/platform/observability/logger';
import { createMemoryStateDomainAdapter } from '@sniptale/platform/data/state-manager/memory-adapter';
import { stateManager } from '../state-manager';
import {
  isActivePersistenceMutationPermit,
  isPersistenceMutationTransitionHeld,
  runWithPersistentDataErasureBarrier,
  runWithPersistenceMutationPermit,
  type PersistenceMutationPermit,
} from '../mutation-barrier';
import {
  DatabaseAdmissionError,
  PersistenceResetInterruptedError,
  inspectDatabaseAdmission,
  runAlphaPersistenceReset,
  runRecoveryPersistenceReset,
  type DatabaseAdmissionStatus,
} from './admission';
import { handleDatabaseUpgrade } from './upgrade/core.ts';
import {
  DB_NAME,
  DB_VERSION,
  EXPECTED_INDEXES,
  EXPECTED_STORES,
  LEGACY_ALPHA_DB_NAMES,
} from './core.stores.ts';

export * from './core.stores.ts';

/** A participant in the caller's admitted native write transaction. */
export type IndexedDbWriteTransaction = IDBPTransaction<unknown, string[], 'readwrite'>;

const logger = createLogger({ namespace: 'SharedDbCore' });

interface DbDeletionEvent {
  dbName: string;
  dbVersion: number;
}

type DbDeletionListener = (event: DbDeletionEvent) => void;

interface DbTerminationEvent {
  dbName: string;
  dbVersion: number;
}

type DbTerminationListener = (event: DbTerminationEvent) => void;

interface MissingStoreIndexes {
  storeName: string;
  indexNames: string[];
}

function createDbCoreState() {
  return {
    databaseReady: false,
    preparedDatabase: null as IDBPDatabase | null,
    dbDeletionListeners: new Set<DbDeletionListener>(),
    dbTerminationListeners: new Set<DbTerminationListener>(),
    preparationPromise: null as Promise<void> | null,
  };
}

const DB_CORE_STATE_DOMAIN = 'shared.db.core';
const DB_PROMISE_KEY = 'dbPromise';
const PERSISTENT_STORAGE_PROMISE_KEY = 'persistentStoragePromise';

stateManager.registerDomain(DB_CORE_STATE_DOMAIN, {
  adapter: createMemoryStateDomainAdapter(),
});

const defaultDbCoreState = createLazyDefaultOwner(createDbCoreState);

function getDbCoreState() {
  return defaultDbCoreState.getOwner();
}

function getMissingStores(db: IDBPDatabase) {
  const stores = Array.from(db.objectStoreNames);
  return EXPECTED_STORES.filter((storeName) => !stores.includes(storeName));
}

function hasExpectedStores(db: IDBPDatabase) {
  return getMissingStores(db).length === 0;
}

function getAvailableIndexNames(db: IDBPDatabase, storeName: string) {
  const tx = db.transaction(storeName, 'readonly');
  return Array.from(tx.objectStore(storeName).indexNames);
}

function getMissingIndexes(db: IDBPDatabase) {
  const missingIndexes: MissingStoreIndexes[] = [];

  for (const [storeName, expectedIndexNames] of Object.entries(EXPECTED_INDEXES)) {
    const availableIndexNames = getAvailableIndexNames(db, storeName);
    const missingStoreIndexes = expectedIndexNames.filter(
      (indexName) => !availableIndexNames.includes(indexName)
    );
    if (missingStoreIndexes.length > 0) {
      missingIndexes.push({ storeName, indexNames: missingStoreIndexes });
    }
  }

  return missingIndexes;
}

function hasExpectedIndexes(db: IDBPDatabase) {
  return getMissingIndexes(db).length === 0;
}

function createStoreMismatchError(db: IDBPDatabase) {
  const missingStores = getMissingStores(db);
  const availableStores = Array.from(db.objectStoreNames);

  logger.error('Database schema mismatch detected', {
    availableStores,
    dbName: DB_NAME,
    dbVersion: DB_VERSION,
    missingStores,
  });

  return new Error(
    `IndexedDB schema mismatch for ${DB_NAME}: missing stores ${missingStores.join(', ')}`
  );
}

function createIndexMismatchError(db: IDBPDatabase) {
  const missingIndexes = getMissingIndexes(db);
  const availableIndexes = Object.fromEntries(
    Array.from(db.objectStoreNames, (storeName) => [
      storeName,
      Array.from(getAvailableIndexNames(db, storeName)),
    ])
  );
  const missingIndexPaths = missingIndexes.flatMap(({ storeName, indexNames }) =>
    indexNames.map((indexName) => `${storeName}.${indexName}`)
  );

  logger.error('Database schema index mismatch detected', {
    availableIndexes,
    dbName: DB_NAME,
    dbVersion: DB_VERSION,
    missingIndexes,
  });

  return new Error(
    `IndexedDB schema mismatch for ${DB_NAME}: missing indexes ${missingIndexPaths.join(', ')}`
  );
}

function notifyDbDeletionListeners() {
  const state = getDbCoreState();
  const event: DbDeletionEvent = {
    dbName: DB_NAME,
    dbVersion: DB_VERSION,
  };

  for (const listener of [...state.dbDeletionListeners]) {
    try {
      listener(event);
    } catch (error) {
      logger.warn('Database deletion listener threw', error);
    }
  }
}

function notifyDbTerminationListeners() {
  const state = getDbCoreState();
  const event: DbTerminationEvent = {
    dbName: DB_NAME,
    dbVersion: DB_VERSION,
  };

  for (const listener of state.dbTerminationListeners) {
    try {
      listener(event);
    } catch (error) {
      logger.warn('Database termination listener threw', error);
    }
  }
}

export async function requestPersistentStorageGrant(): Promise<boolean> {
  if (!navigator.storage?.persist) {
    return false;
  }

  return createPersistentStorageGrantPromise();
}

async function createPersistentStorageGrantPromise(): Promise<boolean> {
  const stored = await stateManager.read<Promise<boolean>>(
    DB_CORE_STATE_DOMAIN,
    PERSISTENT_STORAGE_PROMISE_KEY
  );
  if (stored) {
    return stored;
  }

  const persistentStoragePromise = navigator.storage.persist().catch(() => false);
  await stateManager.write(
    DB_CORE_STATE_DOMAIN,
    PERSISTENT_STORAGE_PROMISE_KEY,
    persistentStoragePromise
  );
  return persistentStoragePromise;
}

async function openStoresWithMaintenance(): Promise<IDBPDatabase> {
  await runStorageStartupPhase('database-persistence-grant', requestPersistentStorageGrant).catch(
    () => false
  );
  let openedDb: IDBPDatabase | null = null;
  let openingBlocked = false;
  let rejectBlocked!: (error: DatabaseAdmissionError) => void;
  const blockedResult = new Promise<never>((_resolve, reject) => {
    rejectBlocked = reject;
  });
  const opening = openDB(DB_NAME, DB_VERSION, {
    upgrade: handleDatabaseUpgrade,
    blocked() {
      openingBlocked = true;
      logger.warn('Database upgrade blocked by another tab');
      rejectBlocked(
        new DatabaseAdmissionError({
          databaseVersion: null,
          reason: 'connection-blocked',
          status: 'blocked',
        })
      );
    },
    blocking(_currentVersion, blockedVersion) {
      if (blockedVersion === null) {
        logger.warn('This tab is blocking a database deletion');
        notifyDbDeletionListeners();
      } else {
        logger.warn('This tab is blocking a database upgrade');
      }
      openedDb?.close();
      getDbCoreState().databaseReady = false;
      getDbCoreState().preparedDatabase = null;
      void stateManager.remove(DB_CORE_STATE_DOMAIN, DB_PROMISE_KEY);
    },
    terminated() {
      logger.error('Database connection terminated unexpectedly');
      getDbCoreState().databaseReady = false;
      getDbCoreState().preparedDatabase = null;
      void stateManager.remove(DB_CORE_STATE_DOMAIN, DB_PROMISE_KEY);
      notifyDbTerminationListeners();
    },
  }).then((db) => {
    if (openingBlocked) {
      db.close();
      throw new DatabaseAdmissionError({
        databaseVersion: null,
        reason: 'connection-blocked',
        status: 'blocked',
      });
    }
    return db;
  });
  const db = await runStorageStartupPhase('database-open', () =>
    Promise.race([opening, blockedResult])
  );
  openedDb = db;

  if (!hasExpectedStores(db)) {
    const error = createStoreMismatchError(db);
    db.close();
    throw error;
  }

  if (!hasExpectedIndexes(db)) {
    const error = createIndexMismatchError(db);
    db.close();
    throw error;
  }

  return withIndexedRowProjections(db);
}

export { requestPersistentStorageGrant as ensurePersistentStorage };

/** Capture the current native handle without opening or repairing storage. */
export function capturePreparedDatabase(): IDBPDatabase | null {
  const state = getDbCoreState();
  return state.databaseReady ? state.preparedDatabase : null;
}

export function initDB(permit?: PersistenceMutationPermit): Promise<IDBPDatabase> {
  if (isActivePersistenceMutationPermit(permit)) {
    if (!getDbCoreState().databaseReady) {
      return Promise.reject(
        new DatabaseAdmissionError({
          databaseVersion: null,
          reason: 'connection-blocked',
          status: 'blocked',
        })
      );
    }
    return openDbAuthority();
  }
  return prepareDatabase().then(() =>
    runWithPersistenceMutationPermit((activePermit) => initDB(activePermit))
  );
}

export async function prepareDatabaseForRecovery(): Promise<DatabaseAdmissionStatus> {
  try {
    await prepareDatabase(true);
    return { databaseVersion: DB_VERSION, status: 'ready' };
  } catch (error) {
    if (error instanceof DatabaseAdmissionError) return error.admission;
    throw error;
  }
}

export { inspectDatabaseAdmission };

function requireDatabaseOwner() {
  if (Reflect.has(globalThis, 'sniptaleConnectedGallery'))
    throw new DatabaseAdmissionError({
      databaseVersion: null,
      reason: 'connection-blocked',
      status: 'blocked',
    });
}

async function prepareDatabase(allowAlphaReset = false): Promise<void> {
  requireDatabaseOwner();
  const state = getDbCoreState();
  if (state.databaseReady) return;
  // Do not queue exclusive admission behind this context's staged shared lease.
  // Fail before joining an in-flight preparation too: it may already wait for that
  // lease. The publication owner releases the lease on rejection; a fresh retry
  // then enters the normal erasure barrier. Never bypass that barrier for reset.
  if (isPersistenceMutationTransitionHeld()) {
    throw new DatabaseAdmissionError({
      databaseVersion: null,
      reason: 'connection-blocked',
      status: 'blocked',
    });
  }
  if (state.preparationPromise) return state.preparationPromise;
  const preparation = runWithPersistentDataErasureBarrier(async () => {
    let admission = await runStorageStartupPhase('database-schema-check', inspectDatabaseAdmission);
    if (
      allowAlphaReset &&
      admission.status === 'blocked' &&
      (admission.reason === 'alpha-reset-required' ||
        admission.reason === 'recovery-reset-required')
    ) {
      await closeDbAuthority();
      if (admission.reason === 'alpha-reset-required') {
        try {
          await runAlphaPersistenceReset();
        } catch (error) {
          if (!(error instanceof PersistenceResetInterruptedError)) throw error;
          throw new DatabaseAdmissionError({
            databaseVersion: null,
            reason: 'recovery-reset-failed',
            status: 'blocked',
          });
        }
      } else {
        try {
          await runRecoveryPersistenceReset();
        } catch {
          throw new DatabaseAdmissionError({
            databaseVersion: null,
            reason: 'recovery-reset-failed',
            status: 'blocked',
          });
        }
      }
      admission = await runStorageStartupPhase('database-schema-check', inspectDatabaseAdmission);
    }
    if (admission.status !== 'ready') throw new DatabaseAdmissionError(admission);
    const preparedDatabase = await openDbAuthority();
    const verified = await runStorageStartupPhase(
      'database-schema-check',
      inspectDatabaseAdmission
    );
    if (verified.status !== 'ready') throw new DatabaseAdmissionError(verified);
    state.preparedDatabase = preparedDatabase;
    state.databaseReady = true;
  });
  const observed = runStorageStartupPhase('database-admission', () => preparation);
  state.preparationPromise = observed;
  try {
    await observed;
  } finally {
    if (Object.is(state.preparationPromise, observed)) state.preparationPromise = null;
  }
}

function openDbAuthority() {
  return stateManager
    .mutate<Promise<IDBPDatabase>>(DB_CORE_STATE_DOMAIN, DB_PROMISE_KEY, (current) => {
      return current ?? createDbPromise();
    })
    .then(({ value }) => value as Promise<IDBPDatabase>);
}

function createDbPromise() {
  const dbPromise = openStoresWithMaintenance().catch((error) => {
    void stateManager.remove(DB_CORE_STATE_DOMAIN, DB_PROMISE_KEY);
    throw error;
  });
  return dbPromise;
}

function deleteDatabase(name: string) {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }

  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB deletion failed'));
    request.onblocked = () => reject(new Error('IndexedDB deletion was blocked'));
    request.onsuccess = () => resolve();
  });
}

async function closeDbAuthority(): Promise<void> {
  const state = getDbCoreState();
  state.databaseReady = false;
  state.preparedDatabase = null;
  const cachedDb = await stateManager.read<IDBPDatabase>(DB_CORE_STATE_DOMAIN, DB_PROMISE_KEY);
  await stateManager.remove(DB_CORE_STATE_DOMAIN, DB_PROMISE_KEY);
  cachedDb?.close();
}

export async function eraseSniptaleDatabaseForPrivacyErasure(): Promise<void> {
  requireDatabaseOwner();
  notifyDbDeletionListeners();
  await closeDbAuthority();
  for (const name of [DB_NAME, ...LEGACY_ALPHA_DB_NAMES]) await deleteDatabase(name);
}

export async function verifySniptaleDatabaseAbsentAfterPrivacyErasure(): Promise<boolean> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') {
    return false;
  }
  const ownedNames = new Set([DB_NAME, ...LEGACY_ALPHA_DB_NAMES]);
  return (await indexedDB.databases()).every(
    (database) => !database.name || !ownedNames.has(database.name)
  );
}

export async function resetDatabaseFromRecovery(): Promise<DatabaseAdmissionStatus> {
  requireDatabaseOwner();
  await runWithPersistentDataErasureBarrier(async () => {
    await closeDbAuthority();
    await runRecoveryPersistenceReset();
  });
  return prepareDatabaseForRecovery();
}

/** Subscribes to canonical database deletion signals before connections close or deletion starts. */
export function subscribeToDbDeletion(listener: DbDeletionListener): () => void {
  const state = getDbCoreState();
  state.dbDeletionListeners.add(listener);

  return () => {
    state.dbDeletionListeners.delete(listener);
  };
}

export function subscribeToDbTermination(listener: DbTerminationListener): () => void {
  const state = getDbCoreState();
  state.dbTerminationListeners.add(listener);

  return () => {
    state.dbTerminationListeners.delete(listener);
  };
}

/** Uses the database key order for bounded compound-index pagination. */
export function compareIndexedDbKeys(first: IDBValidKey, second: IDBValidKey): number {
  return indexedDB.cmp(first, second);
}
