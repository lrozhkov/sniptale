import { betaV89Fixture } from './beta-v89';

/** Admit saved camera split framing without rewriting existing rows. */
export const betaV90Fixture = {
  ...betaV89Fixture,
  databaseVersion: 90,
  expectedDigest: '6cad1883ff4a9c42cf51641bcc2510c07e19e605c971daca25001fc94d79f776',
  domainVersions: { ...betaV89Fixture.domainVersions, mediaLibrary: 62, videoProjects: 20 },
} as const;
