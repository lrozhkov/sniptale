import { betaV99Fixture } from './beta-v99';

/** Admit atomic timeline insertions without rewriting existing projects. */
export const betaV100Fixture = {
  ...betaV99Fixture,
  databaseVersion: 100,
  expectedDigest: '57d0060f880d08ed0dcbbd8c5e110c7443eb99a3d796019a9867196229f3d8ef',
  domainVersions: { ...betaV99Fixture.domainVersions, mediaLibrary: 72 },
} as const;
