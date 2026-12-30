import { begin, db, digest, permit, setupSetStorage, staged } from './fixtures.test-support';
import { expect, it, vi } from 'vitest';
import { listAssetObjectIds, listWritingAssetIds } from '../../assets';
import { NATIVE_TRANSFER_CHUNKS_STORE } from '../../infrastructure/indexed-db/core.stores';
import { withRecordingSetAssets } from './assets';
import { readSetPart, saveSetPart } from './pending';

setupSetStorage();

it('streams separate objects and cleans both when the second source is unusable', async () => {
  const commit = vi.fn();
  const inspect = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('codec'));
  const t = await staged();
  await expect(withRecordingSetAssets(t, permit, inspect, commit)).rejects.toThrow('codec');
  expect(await inspect.mock.calls[0]![0].text()).toBe('partAB');
  expect(commit).not.toHaveBeenCalled();
  expect(await listAssetObjectIds()).toEqual([]);
  expect(await listWritingAssetIds()).toEqual([]);
  expect(await db.count(NATIVE_TRANSFER_CHUNKS_STORE)).toBe(4);
});

it('requires staged and whole-file integrity before inspection', async () => {
  const t = await staged();
  const inspect = vi.fn();
  const corrupt = {
    sessionId: t.progress.id,
    chunkIndex: 0,
    sha256: digest('xxxx'),
    blob: new Blob(['xxxx']),
  };
  await db.put(NATIVE_TRANSFER_CHUNKS_STORE, corrupt);
  await expect(withRecordingSetAssets(t, permit, inspect, vi.fn())).rejects.toThrow();
  expect(await db.count(NATIVE_TRANSFER_CHUNKS_STORE)).toBe(2);
  const resumed = await begin(t.claim.acceptId);
  expect(await readSetPart(resumed, 0, permit)).toBeNull();
  expect(await readSetPart(resumed, 1, permit)).toBeNull();
  expect(await (await readSetPart(resumed, 2, permit))?.text()).toBe('part');
  await expect(withRecordingSetAssets(resumed, permit, inspect, vi.fn())).rejects.toThrow();
  expect(inspect).not.toHaveBeenCalled();
  const next = await saveSetPart(resumed, 0, new Blob(['part']), digest('part'), permit);
  const fixed = await saveSetPart(next, 1, new Blob(['AB']), digest('AB'), permit);
  const formats = ['video/mp4; codecs="avc1.4d4028"', 'video/mp4; codecs="avc1.42001e"'];
  inspect.mockResolvedValueOnce(formats[0]).mockResolvedValueOnce(formats[1]);
  await withRecordingSetAssets(fixed, permit, inspect, async (originals) => {
    expect(originals.map(({ mimeType }) => mimeType)).toEqual(formats);
    expect(originals.map(({ ref }) => ref.mimeType)).toEqual(['video/mp4', 'video/mp4']);
  });
  expect(inspect).toHaveBeenCalledTimes(2);
  expect(await listAssetObjectIds()).toEqual([]);
});

it('declines insufficient storage without dropping verified chunks', async () => {
  const t = await staged();
  vi.spyOn(navigator.storage, 'estimate').mockResolvedValue({ quota: 10, usage: 0 });
  await expect(withRecordingSetAssets(t, permit, vi.fn(), vi.fn())).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(await db.count(NATIVE_TRANSFER_CHUNKS_STORE)).toBe(4);
  expect(await listAssetObjectIds()).toEqual([]);
});
