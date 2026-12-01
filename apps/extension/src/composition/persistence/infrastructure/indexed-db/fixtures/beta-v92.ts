import { betaV91Fixture } from './beta-v91';

/** Admits mixed timeline delete batch history and retains the existing workspace data. */
export const betaV92Fixture = {
  ...betaV91Fixture,
  databaseVersion: 92,
  // Host must replace with the exact sha256 digest printed by core.stores.fixture.test.ts
  // (beta-v1..beta-v90 fixtures are absent from this minimal copy).
  expectedDigest: '2a1f1d41ec66a9f96f782102c1afe1922da6bbd1f08b2bd96952fbc44ec69371',
  domainVersions: { ...betaV91Fixture.domainVersions, mediaLibrary: 64 },
} as const;
