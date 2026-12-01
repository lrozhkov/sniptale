import { betaV88Fixture } from './beta-v88';

/** Admit Gallery camera anchors without rewriting workspace rows. */
export const betaV89Fixture = {
  ...betaV88Fixture,
  databaseVersion: 89,
  expectedDigest: '1f236efdd280277c88a0f5537fb36e0087b77fd17aeb4a7e15767fb076ca0c35',
  domainVersions: { ...betaV88Fixture.domainVersions, mediaLibrary: 61, videoProjects: 19 },
} as const;
