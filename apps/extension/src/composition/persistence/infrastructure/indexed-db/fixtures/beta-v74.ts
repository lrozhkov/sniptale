import { betaV73Fixture } from './beta-v73';

/** Focus keyframe admission updates only the mediaLibrary contract without changing stored rows. */
export const betaV74Fixture = {
  ...betaV73Fixture,
  databaseVersion: 74,
  expectedDigest: '12c507ea1ca5120227d757a7ecb289d6078bca200c0230bdce50920880ba40aa',
  domainVersions: { ...betaV73Fixture.domainVersions, mediaLibrary: 48 },
} as const;
