import { expect, it } from 'vitest';
import { folderReviewDigest, includeFolderHistory } from './coverage';
import { folder, scope, target, setupFolderDatabase } from './folder-database.test-support';

const f = setupFolderDatabase();

it('changes review identity for a folder-only edit', async () => {
  const digest = () =>
    folderReviewDigest(
      f.db.transaction(['library_folder_state'], 'readonly'),
      scope,
      target.digest
    );
  expect(await digest()).toBe(target.digest);
  const added = await folder('new');
  expect(await digest()).toBeNull();
  const hashes = ['a'.repeat(64), 'b'.repeat(64)];
  const checked = {
    key: 'coverage',
    kind: 'coverage',
    hashes,
    pending: false,
    catalog: target.digest,
    revision: added.revision,
    scope,
  };
  await f.db.put('library_folder_state', checked);
  expect(await digest()).toBe(includeFolderHistory(target.digest, [...hashes].reverse()));
  expect(await digest()).not.toBe(target.digest);
  await f.db.put('library_folder_state', {
    ...checked,
    scope: { ...scope, connectionGeneration: 2 },
  });
  expect(await digest()).toBeNull();
});
