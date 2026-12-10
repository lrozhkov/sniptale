import { betaV95Fixture } from './beta-v95';

/** Admit durable audio placement spanning Freeze without changing workspace rows. */
export const betaV96Fixture = {
  ...betaV95Fixture,
  databaseVersion: 96,
  expectedDigest: 'd1dded1872267cec967afe95b5f7b8d62a1dc0f18b4729202af99d9e5b2b12dc',
  domainVersions: { ...betaV95Fixture.domainVersions, mediaLibrary: 68 },
} as const;
