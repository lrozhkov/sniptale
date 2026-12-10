import { betaV94Fixture } from './beta-v94';

/** Add a project-original eligibility key to the existing native Media reference index. */
export const betaV95Fixture = {
  ...betaV94Fixture,
  databaseVersion: 95,
  expectedDigest: '0e348b84ca508e47a38cbdbcdb30e62125eaa22744df420c4e742dd6f26bb8ad',
  domainVersions: {
    ...betaV94Fixture.domainVersions,
    mediaLibrary: 67,
  },
} as const;
