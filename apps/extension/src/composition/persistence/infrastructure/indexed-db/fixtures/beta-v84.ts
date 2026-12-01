import { betaV83Fixture } from './beta-v83';

/** Fence earlier provenance writers before the online URL repair starts. */
export const betaV84Fixture = {
  ...betaV83Fixture,
  databaseVersion: 84,
  expectedDigest: 'b60fdce1646fcdb704cb1c7ca97a9ce85b19d8ea4fe81b7b749b470765e6239a',
  domainVersions: { ...betaV83Fixture.domainVersions, mediaLibrary: 58 },
} as const;
