import { expect, it } from 'vitest';
import { projectRetentionRow, projectRowReferenceKeys } from '../assets/retention-index-projection';
import { FONT_LIBRARY_STORE } from '../infrastructure/indexed-db/core.stores';

it('history and active exports retain removed faces', () => {
  const key = 'face-file-' + 'a'.repeat(64);
  const row = {
    key,
    assetId: 'font-bytes',
    incarnation: 'first',
    license: '',
    retired: true,
    metadata: {
      family: 'Example',
      fullName: 'Example regular',
      style: 'Regular',
      minWeight: 400,
      maxWeight: 400,
      italic: false,
      format: 'ttf',
      embedding: true,
      notice: '',
    },
  };
  expect(projectRetentionRow(FONT_LIBRARY_STORE, row)).toMatchObject({
    valid: true,
    owners: [{ ownerKind: 'font-library', ownerId: key, role: 'body', assetId: 'font-bytes' }],
  });
  expect(projectRowReferenceKeys(FONT_LIBRARY_STORE, row)).toEqual(
    projectRowReferenceKeys(FONT_LIBRARY_STORE, { ...row, retired: false })
  );
  expect(
    projectRetentionRow(FONT_LIBRARY_STORE, { key: 'mode:tour', enabled: true })
  ).toMatchObject({ valid: true, owners: [] });
  expect(projectRetentionRow(FONT_LIBRARY_STORE, { ...row, key: 'face-golos' }).valid).toBe(false);
});
