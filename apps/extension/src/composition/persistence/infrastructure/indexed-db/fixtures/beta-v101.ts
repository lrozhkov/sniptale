import { betaV100Fixture } from './beta-v100';

/** Admit multi-source Review workspaces without rewriting existing rows or files. */
export const betaV101Fixture = {
  ...betaV100Fixture,
  databaseVersion: 101,
  expectedDigest: 'e66ec7df83b8a3611c8499e0824452971a7aed8678cf22eccb21395450f651af',
  domainVersions: { ...betaV100Fixture.domainVersions, mediaLibrary: 73 },
} as const;
