import { betaV96Fixture } from './beta-v96';

/** Admit durable Freeze lane settings without changing workspace rows. */
export const betaV97Fixture = {
  ...betaV96Fixture,
  databaseVersion: 97,
  expectedDigest: '354974ebbec5fc92f89c70e6db91e409171ffb38d2f777319b20fb1214042dcb',
  domainVersions: { ...betaV96Fixture.domainVersions, mediaLibrary: 69, videoProjects: 22 },
} as const;
