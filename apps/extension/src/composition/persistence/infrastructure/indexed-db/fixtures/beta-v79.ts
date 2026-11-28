import { betaV78Fixture } from './beta-v78';

/**
 * Gallery annotation text anchor admission updates only the mediaLibrary contract
 * without changing stored rows.
 */
export const betaV79Fixture = {
  ...betaV78Fixture,
  databaseVersion: 79,
  expectedDigest: '423dd1a4a241664869b00b84b8ca71725158d829aae6f31afd375fa3524f3010',
  domainVersions: { ...betaV78Fixture.domainVersions, mediaLibrary: 53 },
} as const;
