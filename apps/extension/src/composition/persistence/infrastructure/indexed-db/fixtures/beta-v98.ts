import { betaV97Fixture } from './beta-v97';

/** Admit physical review workspace format 6 without changing v97 rows, stores, or files. */
export const betaV98Fixture = {
  ...betaV97Fixture,
  databaseVersion: 98,
  expectedDigest: 'bfc3ff3f53bc9641b95a35ee3e5994fd1ce4de4472927c79523e3202b779f215',
  domainVersions: { ...betaV97Fixture.domainVersions, mediaLibrary: 70 },
} as const;
