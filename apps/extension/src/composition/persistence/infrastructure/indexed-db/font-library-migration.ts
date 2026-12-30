import type { DatabaseMigrationDescriptor } from './schema-contract-types';
import { FONT_LIBRARY_STORE } from './core.stores';
import { ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD } from './row-index-contract';
import { requireMigrationStores } from './migration-validation';

export const fontLibraryMigration: DatabaseMigrationDescriptor = {
  backupCoverage: 'none',
  domainVersions: [{ domainId: 'fontLibrary', from: 0, to: 1 }],
  estimateAdditionalBytes: async () => 64 * 1024,
  fromDatabaseVersion: 101,
  toDatabaseVersion: 102,
  risk: 'additive',
  stores: [FONT_LIBRARY_STORE],
  migrate(db) {
    if (!db.objectStoreNames.contains(FONT_LIBRARY_STORE)) {
      const store = db.createObjectStore(FONT_LIBRARY_STORE, { keyPath: 'key' });
      store.createIndex(ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true });
    }
    return undefined;
  },
  validate(db) {
    return requireMigrationStores(db, [FONT_LIBRARY_STORE], 'Font library is unavailable.');
  },
};
