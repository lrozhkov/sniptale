import { betaV101Fixture } from './beta-v101';

export const betaV102Fixture = {
  ...betaV101Fixture,
  databaseVersion: 102,
  expectedDigest: '44e13a03e047d10ab84147e9057c849de46646744750ac674e57647c5bdec4a3',
  domainVersions: { ...betaV101Fixture.domainVersions, fontLibrary: 1 },
  stores: [
    ...betaV101Fixture.stores.slice(0, betaV101Fixture.stores.indexOf('state_manager')),
    'font_library',
    ...betaV101Fixture.stores.slice(betaV101Fixture.stores.indexOf('state_manager')),
  ],
  indexes: { ...betaV101Fixture.indexes, font_library: ['retentionReferenceKeys'] },
  records: { ...betaV101Fixture.records, font_library: [] },
} as const;
