import { betaV76Fixture } from './beta-v76';

/**
 * Gallery zoom key motion blur admission updates only the mediaLibrary contract
 * without changing stored rows.
 */
export const betaV77Fixture = {
  ...betaV76Fixture,
  databaseVersion: 77,
  expectedDigest: 'f0a3550bc38efb16e8804c693d0f33f9a85cb3f150cbcfc62fa8d08d05634bbc',
  domainVersions: { ...betaV76Fixture.domainVersions, mediaLibrary: 51 },
} as const;
