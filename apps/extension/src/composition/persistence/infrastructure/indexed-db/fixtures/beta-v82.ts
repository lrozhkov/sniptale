import { betaV81Fixture } from './beta-v81';

/** Native compound media source indexes retain existing durable records. */
export const betaV82Fixture = {
  ...betaV81Fixture,
  databaseVersion: 82,
  expectedDigest: '7e67163c7e7205442370e59ec1a70d59dd8438e009e0878f998f9a9a65160baf',
  domainVersions: { ...betaV81Fixture.domainVersions, mediaLibrary: 56 },
  indexes: {
    ...betaV81Fixture.indexes,
    media_library: [
      ...betaV81Fixture.indexes.media_library,
      'recordingSource',
      'projectAssetSource',
    ],
  },
} as const;
