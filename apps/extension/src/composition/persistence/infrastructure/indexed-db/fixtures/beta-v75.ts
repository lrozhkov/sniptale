import { betaV74Fixture } from './beta-v74';

/**
 * Gallery Style inheritance and transition admission updates only the mediaLibrary contract
 * without changing stored rows.
 */
export const betaV75Fixture = {
  ...betaV74Fixture,
  databaseVersion: 75,
  expectedDigest: 'db41cb27722c90aa44e33f85ac21cbade64fae4f4b0be9cc1289a0d04717e644',
  domainVersions: { ...betaV74Fixture.domainVersions, mediaLibrary: 49 },
} as const;
