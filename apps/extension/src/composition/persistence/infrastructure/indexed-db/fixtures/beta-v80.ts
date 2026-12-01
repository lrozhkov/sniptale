import { betaV79Fixture } from './beta-v79';

/**
 * Gallery audio anchor admission updates only the mediaLibrary contract
 * without changing stored rows.
 */
export const betaV80Fixture = {
  ...betaV79Fixture,
  databaseVersion: 80,
  expectedDigest: '9b21f86e33bcb350e93b3652f780123793a430ab667bf60a6a1feeb3738c3e87',
  domainVersions: { ...betaV79Fixture.domainVersions, mediaLibrary: 54 },
} as const;
