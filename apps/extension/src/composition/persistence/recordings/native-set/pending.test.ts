import {
  begin,
  db,
  delivery,
  digest,
  histories,
  permit,
  setPermit,
  setupSetStorage,
} from './fixtures.test-support';
import { expect, it, vi } from 'vitest';
import {
  NATIVE_TRANSFER_CHUNKS_STORE as CHUNKS,
  NATIVE_TRANSFER_SESSIONS_STORE as SESSIONS,
  VIDEO_REVIEW_IDENTITIES_STORE as IDENTITIES,
} from '../../infrastructure/indexed-db/core.stores';
import { setMemberKey } from './identity';
import {
  beginRecordingSet,
  readSetPart,
  saveSetPart,
  setPart,
  withdrawRecordingSet,
  writeRecordingSet,
  type SetTransfer,
} from './pending';

setupSetStorage();
const first = (t: SetTransfer) => saveSetPart(t, 0, new Blob(['part']), digest('part'), permit);

it('retains the same reservation for a set whose history has not started yet', async () => {
  const { group } = histories();
  const pending = await begin(null, group);
  const again = await begin(pending.claim.acceptId, { ...group, historyLease: 'next' });
  expect(again.claim).toEqual(pending.claim);
  expect(await db.get(SESSIONS, group.recordingIds[0]!)).toBeUndefined();
  await withdrawRecordingSet(group.binding, group.manifestSha256, pending.claim.acceptId, permit);
  await expect(begin(pending.claim.acceptId, group)).rejects.toThrow();
});

it('reserves one recipient and advances a part only once', async () => {
  const [a, b] = await Promise.all([begin(), begin()]);
  expect(a.claim).toEqual(b.claim);
  expect(a.progress.version).not.toBe(b.progress.version);
  const responses = await Promise.allSettled([first(a), first(b)]);
  expect(responses.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await db.count(CHUNKS)).toBe(1);
  const current = await begin(a.claim.acceptId);
  expect(await (await readSetPart(current, 0, permit))?.text()).toBe('part');
  expect(await readSetPart(current, 1, permit)).toBeNull();
  expect(await readSetPart(current, 4, permit)).toBeNull();
  expect(setPart(delivery, 3)).toMatchObject({
    chunkIndex: 1,
    chunkByteOffset: 4,
    chunkRawBytes: 2,
  });
  await expect(first(current).then(() => first(current))).rejects.toThrow();
  await expect(
    beginRecordingSet({ ...delivery, binding: 'b'.repeat(64) }, null, permit)
  ).rejects.toThrow();
  await expect(
    beginRecordingSet({ ...delivery, manifestSha256: 'b'.repeat(64) }, a.claim.acceptId, permit)
  ).rejects.toThrow();
  expect(await db.get(IDENTITIES, setMemberKey(delivery.recordingIds[0]!))).toMatchObject({
    binding: delivery.binding,
  });
});

it('recovers a lost request and expires only staged bytes', async () => {
  await expect(begin('b'.repeat(32))).rejects.toThrow();
  const lost = await begin();
  const retry = await begin();
  expect(retry.claim).toEqual(lost.claim);
  const transfer = await first(retry);
  await expect(begin()).rejects.toThrow();
  await expect(begin('f'.repeat(32))).rejects.toThrow();
  await db.delete(SESSIONS, transfer.progress.id);
  await db.delete(CHUNKS, [transfer.progress.id, 0]);
  await expect(first(transfer)).rejects.toThrow();
  const resumed = await begin(transfer.claim.acceptId);
  expect(resumed.claim).toEqual(transfer.claim);
  expect(await readSetPart(resumed, 0, permit)).toBeNull();
  await first(resumed);
});

it('fences a delayed chunk after withdrawal', async () => {
  const t = await first(await begin());
  const withdraw = (id: string | null, hash = delivery.manifestSha256) =>
    withdrawRecordingSet(delivery.binding, hash, id, permit);
  await withdraw(null);
  await withdraw('0'.repeat(32));
  await withdraw(t.claim.acceptId, '0'.repeat(64));
  expect(await db.count(CHUNKS)).toBe(1);
  await withdraw(t.claim.acceptId);
  await withdraw(t.claim.acceptId);
  await expect(first(t)).rejects.toThrow();
  await expect(begin(t.claim.acceptId)).rejects.toThrow();
  expect(await db.count(CHUNKS)).toBe(0);
  expect(await db.count(SESSIONS)).toBe(0);
});

it('retains a cancellation before delivery and aborts a live transaction', async () => {
  const abort = new AbortController();
  const check = vi.fn();
  await expect(
    writeRecordingSet(setPermit(abort.signal), [], async (tx) => {
      await tx.objectStore(IDENTITIES).add({ key: 'synthetic' });
      check();
      abort.abort();
    })
  ).rejects.toThrow();
  expect(check).toHaveBeenCalledOnce();
  expect(await db.count(IDENTITIES)).toBe(0);
  await withdrawRecordingSet(delivery.binding, delivery.manifestSha256, '0'.repeat(32), permit);
  expect(await db.count(IDENTITIES)).toBe(0);
  await withdrawRecordingSet(delivery.binding, delivery.manifestSha256, null, permit);
  await expect(begin()).rejects.toThrow();
});

it('does not trust an earlier digest after the retained bytes change', async () => {
  const t = await first(await begin());
  const bytes = new Blob(['xxxx']);
  await expect(saveSetPart(t, 1, bytes, digest('xxxx'), permit)).rejects.toThrow();
  await expect(saveSetPart(t, 2, bytes, digest('part'), permit)).rejects.toThrow();
  await db.put(CHUNKS, {
    sessionId: t.progress.id,
    chunkIndex: 0,
    blob: bytes,
    sha256: digest('part'),
  });
  expect(await readSetPart(t, 0, permit)).toBeNull();
  expect(await db.count(CHUNKS)).toBe(1);
});
