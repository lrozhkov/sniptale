import { betaV86Fixture } from './beta-v86';

/** Index existing Scenario lifecycle fields for repair. */
export const betaV87Fixture = {
  ...betaV86Fixture,
  databaseVersion: 87,
  expectedDigest: 'c831ff3fb60ba92a81cb6dfe619e5c5f3a7c233468bea4c63321cde2ec4b29e0',
  domainVersions: {
    ...betaV86Fixture.domainVersions,
    scenarioProjects: 16,
  },
  indexes: {
    ...betaV86Fixture.indexes,
    scenario_projects: [...betaV86Fixture.indexes.scenario_projects, 'retentionStorageClass'],
  },
} as const;
