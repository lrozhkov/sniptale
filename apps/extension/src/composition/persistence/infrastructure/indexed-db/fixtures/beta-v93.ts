import { betaV92Fixture } from './beta-v92';

/** Index existing Trash timestamps across canonical Gallery root stores. */
export const betaV93Fixture = {
  ...betaV92Fixture,
  databaseVersion: 93,
  expectedDigest: '8b9d81c5845a77af20d44abd7b176c7339cc3f76bf91508a1afa423bbe5c5c5f',
  domainVersions: {
    ...betaV92Fixture.domainVersions,
    mediaLibrary: 65,
    videoProjects: 21,
  },
  indexes: {
    ...betaV92Fixture.indexes,
    media_library: [...betaV92Fixture.indexes.media_library, 'trashedAt'],
    video_projects: [...betaV92Fixture.indexes.video_projects, 'trashedAt'],
    image_workspaces: [...betaV92Fixture.indexes.image_workspaces, 'trashedAt'],
    video_workspaces: [...betaV92Fixture.indexes.video_workspaces, 'trashedAt'],
  },
} as const;
