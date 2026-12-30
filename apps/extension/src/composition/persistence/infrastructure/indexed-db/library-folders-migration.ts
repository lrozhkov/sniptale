import type { DatabaseMigrationDescriptor } from './schema-contract-types';
import type { UpgradeDatabase } from './upgrade/types';
import {
  LIBRARY_FOLDERS_STORE,
  LIBRARY_PLACEMENTS_STORE,
  LIBRARY_FOLDER_STATE_STORE,
} from './core.stores';
import { requireMigrationStores } from './migration-validation';

const stores = [
  LIBRARY_FOLDERS_STORE,
  LIBRARY_PLACEMENTS_STORE,
  LIBRARY_FOLDER_STATE_STORE,
] as const;

export function installLibraryFolders(db: UpgradeDatabase): void {
  const folders = db.createObjectStore(LIBRARY_FOLDERS_STORE, { keyPath: 'id' });
  folders.createIndex('nameKey', 'nameKey', { unique: true });
  folders.createIndex('parentKey', 'parentKey');
  const placements = db.createObjectStore(LIBRARY_PLACEMENTS_STORE, { keyPath: 'key' });
  placements.createIndex('folderId', 'folderId');
  const state = db.createObjectStore(LIBRARY_FOLDER_STATE_STORE, { keyPath: 'key' });
  state.createIndex('kind', 'kind');
}

export const libraryFoldersMigration: DatabaseMigrationDescriptor = {
  backupCoverage: 'none',
  domainVersions: [{ domainId: 'libraryFolders', from: 0, to: 1 }],
  estimateAdditionalBytes: async () => 64 * 1024,
  fromDatabaseVersion: 102,
  toDatabaseVersion: 103,
  risk: 'additive',
  stores,
  migrate(db) {
    if (!stores.some((name) => db.objectStoreNames.contains(name))) installLibraryFolders(db);
    return undefined;
  },
  validate(db) {
    return requireMigrationStores(db, stores, 'Library folder indexes are unavailable.');
  },
};
