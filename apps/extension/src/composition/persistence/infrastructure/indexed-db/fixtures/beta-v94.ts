import { betaV93Fixture } from './beta-v93';

/** Add derived local Image project summary store without rewriting canonical rows. */
export const betaV94Fixture = {
  ...betaV93Fixture,
  databaseVersion: 94,
  expectedDigest: 'b2be5d2396d10c81ea25504814b0c9947a291d03206d6cbc3fcbe1f2f4a12650',
  domainVersions: {
    ...betaV93Fixture.domainVersions,
    mediaLibrary: 66,
  },
  stores: [
    ...betaV93Fixture.stores.slice(
      0,
      betaV93Fixture.stores.indexOf('image_workspace_identities') + 1
    ),
    'image_workspace_summaries',
    ...betaV93Fixture.stores.slice(betaV93Fixture.stores.indexOf('image_workspace_identities') + 1),
  ],
  indexes: {
    ...betaV93Fixture.indexes,
    image_workspace_summaries: [],
  },
  records: {
    ...betaV93Fixture.records,
    image_workspace_summaries: [],
  },
} as const;
