import { betaV98Fixture } from './beta-v98';

/** Admit physical review workspace format 7 without changing v98 rows, stores, or files. */
export const betaV99Fixture = {
  ...betaV98Fixture,
  databaseVersion: 99,
  expectedDigest: '3d0ac514097aad33898c3e9a11f6230809cf45d3050f374ea899242b753c007c',
  domainVersions: { ...betaV98Fixture.domainVersions, mediaLibrary: 71 },
} as const;
