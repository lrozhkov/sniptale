import { betaV102Fixture } from './beta-v102';

export const betaV103Fixture = {
  ...betaV102Fixture,
  databaseVersion: 103,
  expectedDigest: '3c2eaa87b4ebb812b605ed0905079607c4eec97dc039d8baa43ca4defb052ebc',
  domainVersions: { ...betaV102Fixture.domainVersions, libraryFolders: 1 },
  stores: [
    ...betaV102Fixture.stores.slice(0, betaV102Fixture.stores.indexOf('state_manager')),
    'library_folders',
    'library_placements',
    'library_folder_state',
    ...betaV102Fixture.stores.slice(betaV102Fixture.stores.indexOf('state_manager')),
  ],
  indexes: {
    ...betaV102Fixture.indexes,
    library_folders: ['nameKey', 'parentKey'],
    library_placements: ['folderId'],
    library_folder_state: ['kind'],
  },
  records: {
    ...betaV102Fixture.records,
    library_folders: [],
    library_placements: [],
    library_folder_state: [],
  },
} as const;
