import { betaV75Fixture } from './beta-v75';

/**
 * Gallery 3D composition admission updates only the mediaLibrary contract
 * without changing stored rows.
 */
export const betaV76Fixture = {
  ...betaV75Fixture,
  databaseVersion: 76,
  expectedDigest: '509a71e95239bd7759a5c579533d1297d8ab31d3f5936a9ec3b85f125a44f1b2',
  domainVersions: { ...betaV75Fixture.domainVersions, mediaLibrary: 50 },
} as const;
