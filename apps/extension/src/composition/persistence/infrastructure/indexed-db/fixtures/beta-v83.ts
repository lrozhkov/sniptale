import { betaV82Fixture } from './beta-v82';

/** The sparse draft locator preserves the existing Library lifecycle and media bytes. */
export const betaV83Fixture = {
  ...betaV82Fixture,
  databaseVersion: 83,
  expectedDigest: '01b35b8168544aa4ffb74de2921b3df8728efb6c064bd65ecd984c2480f6f60c',
  domainVersions: { ...betaV82Fixture.domainVersions, mediaLibrary: 57 },
  indexes: {
    ...betaV82Fixture.indexes,
    media_library: [...betaV82Fixture.indexes.media_library, 'draftExpiry'],
  },
} as const;
