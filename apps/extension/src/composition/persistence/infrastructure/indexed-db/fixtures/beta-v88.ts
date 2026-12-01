import { betaV87Fixture } from './beta-v87';

/** Select legacy Quick Edit heads by their stored format. */
export const betaV88Fixture = {
  ...betaV87Fixture,
  databaseVersion: 88,
  expectedDigest: '6275ef1521f43f40e10b3d754bd52d4183fe7ce5bca15f6a68bf0b84e8beb757',
  domainVersions: { ...betaV87Fixture.domainVersions, mediaLibrary: 60 },
  indexes: {
    ...betaV87Fixture.indexes,
    video_workspaces: [...betaV87Fixture.indexes.video_workspaces, 'formatVersion'],
  },
} as const;
