import { betaV77Fixture } from './beta-v77';

/**
 * Gallery cursor appearance admission updates only the mediaLibrary contract
 * without changing stored rows.
 */
export const betaV78Fixture = {
  ...betaV77Fixture,
  databaseVersion: 78,
  expectedDigest: 'b87bc4a2ed5f835724b7bf6a62f8f335556e77eeb4a11083ac3a98c9c95c7337',
  domainVersions: { ...betaV77Fixture.domainVersions, mediaLibrary: 52 },
} as const;
