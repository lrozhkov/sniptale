import { betaV85Fixture } from './beta-v85';

/** Index existing lifecycle fields to select temporary Montage retention work. */
export const betaV86Fixture = {
  ...betaV85Fixture,
  databaseVersion: 86,
  expectedDigest: 'a5bb0e475f9bfa4b86410dd231ba42176d87748acad8c963fc860224e6c6e775',
  domainVersions: {
    ...betaV85Fixture.domainVersions,
    recordings: 7,
    mediaLibrary: 59,
    videoProjects: 18,
  },
  indexes: {
    ...betaV85Fixture.indexes,
    recordings: [...betaV85Fixture.indexes.recordings, 'retentionStorageClass'],
    media_library: [...betaV85Fixture.indexes.media_library, 'retentionStorageClass'],
    video_projects: [...betaV85Fixture.indexes.video_projects, 'retentionStorageClass'],
  },
} as const;
