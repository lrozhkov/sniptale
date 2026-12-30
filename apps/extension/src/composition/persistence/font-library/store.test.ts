import {
  createVectorLibraryTestHarness,
  vectorTestState as state,
} from '../vector-elements/test-support';
import { openDB } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as core from '../infrastructure/indexed-db/core';
import { completePhysicalDeleteOperation } from '../assets/operations';
import { fontPublicationAdapter } from './publication';
import {
  fontFavorites,
  beginFontPublication,
  readFontAsset,
  readFontMode,
  storedFont,
  storedFonts,
  updateFont,
  beginFontPreference,
} from './store';
import type { FontMetadata } from '../../../features/fonts/types';
import type { AssetReadyJournal } from '../assets/contracts';
import type { FontRecord } from './contracts';

let harness: Awaited<ReturnType<typeof createVectorLibraryTestHarness>>;
beforeEach(async () => {
  harness = await createVectorLibraryTestHarness(openDB);
  vi.spyOn(core, 'capturePreparedDatabase').mockReturnValue(harness.db);
});
afterEach(() => {
  harness.close();
  vi.restoreAllMocks();
});
function publishFont(data: ArrayBuffer, details: FontMetadata) {
  return beginFontPublication().publish(data, details);
}

const metadata: FontMetadata = {
  family: 'Example',
  fullName: 'Example regular',
  style: 'Regular',
  minWeight: 400,
  maxWeight: 400,
  italic: false,
  format: 'ttf',
  embedding: true,
  notice: 'Notice',
};
const bytes = new Uint8Array([5, 6, 7, 8]).buffer;

async function create() {
  await publishFont(bytes, metadata);
  const record = (await storedFonts())[0]!;
  const ref = await harness.db.get('asset_refs', record.assetId);
  const journal: AssetReadyJournal<FontRecord> = {
    journalId: 'original',
    domain: fontPublicationAdapter.domain,
    assetRefs: [ref],
    payload: record,
    createdAt: 1,
  };
  return { record, journal };
}

it('parallel imports keep both families and deduplicate identical bytes', async () => {
  const outcomes = await Promise.all([
    publishFont(bytes, metadata),
    publishFont(bytes, metadata),
    publishFont(new Uint8Array([3]).buffer, metadata),
  ]);
  expect(outcomes.sort()).toEqual(['added', 'added', 'duplicate']);
  expect(state.bytes.size).toBe(2);
  expect(await storedFonts()).toHaveLength(2);
  expect(await harness.db.count('asset_owners')).toBe(2);
});

it('late publication cannot undo deletion or restore', async () => {
  const { record, journal } = await create();
  await updateFont(record.key, record.incarnation, { retired: true });
  await expect(fontPublicationAdapter.publish(journal)).rejects.toThrow();
  expect(await storedFonts()).toEqual([]);
  expect(await publishFont(bytes, metadata)).toBe('restored');
  await expect(fontPublicationAdapter.publish(journal)).rejects.toThrow();
  expect((await storedFont(record.key))?.incarnation).not.toBe(record.incarnation);
});

it('old deletion cannot remove a recreated family', async () => {
  const { record } = await create();
  await updateFont(record.key, record.incarnation, { retired: true });
  await publishFont(bytes, metadata);
  await expect(updateFont(record.key, record.incarnation, { retired: true })).rejects.toThrow();
  expect((await readFontAsset(record.key)).row.retired).toBe(false);
  expect(state.bytes.size).toBe(1);
});

it('retry after failure or refusal publishes once', async () => {
  state.failJournal = true;
  await expect(publishFont(bytes, metadata)).rejects.toThrow('ready refused');
  expect(state.bytes.size).toBe(0);
  expect(await storedFonts()).toEqual([]);
  state.failJournal = false;
  const { record } = await create();
  expect(await publishFont(bytes, metadata)).toBe('duplicate');
  await updateFont(record.key, record.incarnation, { license: 'Notice' });
  await expect(updateFont(record.key, record.incarnation, { license: '' })).rejects.toThrow();
  expect((await readFontAsset(record.key)).row.license).toBe('Notice');
  expect(await harness.db.count('asset_refs')).toBe(1);
});

it('independent editor modes and stars survive concurrent edits', async () => {
  const writeFontPreference = beginFontPreference();
  await Promise.all([
    writeFontPreference('mode:image', true),
    writeFontPreference('mode:guide', true),
    writeFontPreference('star:face-golos', true),
    writeFontPreference('star:face-marck', true),
  ]);
  await writeFontPreference('mode:guide', false);
  expect(await readFontMode('image')).toBe(true);
  expect(await readFontMode('guide')).toBe(false);
  expect(await readFontMode('video')).toBe(false);
  expect(await readFontMode('tour')).toBe(false);
  expect(await fontFavorites()).toEqual(['face-golos', 'face-marck']);
  expect(await storedFonts()).toEqual([]);
});

it('refuses mismatched file contents and missing physical resources', async () => {
  const { record } = await create();
  state.bytes.set(record.assetId, new Blob([new Uint8Array([1, 2, 3, 4])]));
  await expect(readFontAsset(record.key)).rejects.toThrow();
  state.bytes.clear();
  await expect(readFontAsset(record.key)).rejects.toThrow();
});

it('restores a missing resource only from identical bytes and preserves the local license', async () => {
  const { record } = await create();
  await updateFont(record.key, record.incarnation, { license: 'My permission' });
  state.bytes.clear();
  expect(await publishFont(bytes, metadata)).toBe('restored');
  const next = await readFontAsset(record.key);
  expect(next.row.license).toBe('My permission');
  expect(next.row.assetId).not.toBe(record.assetId);
  expect(await harness.db.get('asset_refs', record.assetId)).toBeUndefined();
  expect(await harness.db.count('asset_owners')).toBe(1);
  expect(await harness.db.getAll('asset_operations')).toMatchObject([
    { assetIds: [record.assetId] },
  ]);
});

it('replays deletion of the replaced corrupt object without removing the repaired face', async () => {
  const { record } = await create();
  state.bytes.set(record.assetId, new Blob([new Uint8Array([0, 2, 4, 6])]));
  expect(await publishFont(bytes, metadata)).toBe('restored');
  const ops = await harness.db.getAll('asset_operations');
  expect(ops).toHaveLength(1);
  for (const operation of ops) await completePhysicalDeleteOperation(operation);
  expect(state.bytes.has(record.assetId)).toBe(false);
  expect(await harness.db.count('asset_operations')).toBe(0);
  expect((await readFontAsset(record.key)).bytes).toEqual(bytes);
});

it('preserves a second asset owner and its reference on repair', async () => {
  const { record } = await create();
  const old = await harness.db.get('asset_refs', record.assetId);
  await harness.db.put('asset_owners', {
    ownerKind: 'image-workspace',
    ownerId: 'another',
    role: 'body',
    assetId: record.assetId,
  });
  state.bytes.clear();
  expect(await publishFont(bytes, metadata)).toBe('restored');
  expect(await harness.db.get('asset_refs', record.assetId)).toEqual(old);
  expect(await harness.db.count('asset_operations')).toBe(0);
  expect(await harness.db.count('asset_owners')).toBe(2);
});
