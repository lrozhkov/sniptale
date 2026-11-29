import { betaV84Fixture } from './beta-v84';

/** Rebuild the derived video project and detached export reference keys. */
export const betaV85Fixture = {
  ...betaV84Fixture,
  databaseVersion: 85,
  expectedDigest: '680c1a8a89dd4de2287f76f6e85cf703a2fd637574b37ebc96c2f9d03ede0310',
  domainVersions: { ...betaV84Fixture.domainVersions, videoProjects: 17 },
} as const;
