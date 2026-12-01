import { betaV80Fixture } from './beta-v80';

/**
 * Gallery interaction anchor admission updates only the mediaLibrary contract
 * without changing stored rows.
 */
export const betaV81Fixture = {
  ...betaV80Fixture,
  databaseVersion: 81,
  expectedDigest: 'bedb36c7fff9e5dfe12fda4c2458f04e482f0dc88200445153afe43458891440',
  domainVersions: { ...betaV80Fixture.domainVersions, mediaLibrary: 55 },
} as const;
