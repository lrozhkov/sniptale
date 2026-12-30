import { expect, it } from 'vitest';
import {
  MAX_CATALOG_MANIFEST_BYTES,
  MAX_CATALOG_METADATA_BYTES,
} from '../../composition/persistence/sync-catalog/limits';
import { listCatalogEntries } from './catalog-listing';
import type { SyncRemoteStore } from './remote-store';
import { hashSyncText } from './wire-record';

function listing(delta: number) {
  const prefix = `.sniptale/${hashSyncText('space')}/records/`;
  const objects = Array.from({ length: 16 }, (_, i) => {
    const key =
      prefix +
      '00000000-0000-0000-0000-' +
      String(i).padStart(12, '0') +
      '-' +
      'a'.repeat(64) +
      '.json';
    return { key, size: MAX_CATALOG_MANIFEST_BYTES - key.length };
  });
  objects[15]!.size += delta;
  const remote: SyncRemoteStore = {
    async list() {
      return { objects, prefixes: [], nextCursor: null };
    },
    async read() {
      throw new Error('No body reads in the inventory pass.');
    },
    async write() {
      throw new Error('No server writes.');
    },
    async stat() {
      throw new Error('No file checks.');
    },
  };
  return { remote, objects };
}

it.each([-1, 0, 1])(
  'bounds every part at exactly 64 MiB with a delta of %i byte',
  async (delta) => {
    const { remote } = listing(delta);
    const result = await listCatalogEntries(remote, 'space', new AbortController().signal);
    expect(result.metadataBytes).toBe(MAX_CATALOG_METADATA_BYTES + delta);
    expect(result.parts).toHaveLength(delta === 1 ? 2 : 1);
    expect(result.parts.flat()).toHaveLength(16);
    for (const part of result.parts)
      expect(part.reduce((n, item) => n + item.size + item.key.length, 0)).toBeLessThanOrEqual(
        MAX_CATALOG_METADATA_BYTES
      );
  }
);
it('does not partition malformed metadata to evade the listing limit', async () => {
  const { remote, objects } = listing(0);
  objects.push({ key: 'bad', size: 1 });
  await expect(
    listCatalogEntries(remote, 'space', new AbortController().signal)
  ).rejects.toMatchObject({ code: 'metadata-limit' });
});
it('refuses a concurrent change in the size of an immutable entry', async () => {
  const { remote, objects } = listing(1);
  objects.push({ ...objects[0]!, size: 1 });
  await expect(
    listCatalogEntries(remote, 'space', new AbortController().signal)
  ).rejects.toMatchObject({ code: 'unavailable' });
});
