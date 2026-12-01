import { betaV90Fixture } from './beta-v90';

/** Admits Source batch history and retains the existing workspace data. */
export const betaV91Fixture = {
  ...betaV90Fixture,
  databaseVersion: 91,
  expectedDigest: 'bcbbdb6c89cbbba228f9e38500acce0a561fd27e02c6ca665109efadf59ecebf',
  domainVersions: { ...betaV90Fixture.domainVersions, mediaLibrary: 63 },
} as const;
