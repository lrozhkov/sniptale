import { betaV72Fixture } from './beta-v72';

/** Source Style admission updates only the mediaLibrary contract without changing stored rows. */
export const betaV73Fixture = {
  ...betaV72Fixture,
  databaseVersion: 73,
  expectedDigest: '98b3688bff04a4cb434fb033ac8f7c7e6c7374b79d094774277a724e41ec1031',
  domainVersions: { ...betaV72Fixture.domainVersions, mediaLibrary: 47 },
} as const;
