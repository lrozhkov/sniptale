import { z } from 'zod';
import { createRecordingMediaId } from '../../../../features/media-hub/media-id';
import { isSetDigest } from '../../../../contracts/native-app/recording-set-manifest';
import { hashResidencyBlob } from '../../assets/opfs-residency';
import {
  initDB,
  MEDIA_LIBRARY_STORE,
  NATIVE_TRANSFER_CHUNKS_STORE as CHUNKS,
  NATIVE_TRANSFER_SESSIONS_STORE as SESSIONS,
  STORE_NAME,
  VIDEO_REVIEW_IDENTITIES_STORE as IDENTITIES,
  type IndexedDbWriteTransaction,
} from '../../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../../infrastructure/indexed-db/mutation';
import { abortIndexedDbMutation } from '../../infrastructure/indexed-db/transaction';
import {
  RECORDING_CURSOR_TRAJECTORIES_STORE,
  RECORDING_CURSOR_BLOCKS_STORE,
  RECORDING_EVENTS_STORE,
} from '../../infrastructure/indexed-db/core.stores';
import { isNativeRecordingHistoryParent } from '../native-history/guards';
import { retireNativeRecordingHistoryInTransaction } from '../native-history/retirement';
import { readVideoReviewIdentity } from '../../review-workspaces/identity';
import { createStrictRecordingTransaction } from '../recovery/transaction';
import {
  randomSetKey,
  readSetClaim,
  setIdentityKey,
  setMemberKey,
  SetRefusal,
  type SetClaim,
  type SetDelivery,
  type SetPublication,
} from './identity';

export interface SetPermit {
  signal: AbortSignal;
  assertCurrent(): void;
  verify(): Promise<void>;
}

const stagingStores = [IDENTITIES, SESSIONS, CHUNKS];
type Tx = IndexedDbWriteTransaction;

function conflict(): never {
  throw new SetRefusal('duplicate-or-replay');
}

/** Every participant, including final publication, uses the same cancellation boundary. */
export function writeRecordingSet<T>(
  permit: SetPermit,
  stores: string[],
  work: (tx: Tx) => Promise<T>
): Promise<T> {
  return runWithIndexedDbMutation(async (db) => {
    await permit.verify();
    permit.assertCurrent();
    const tx = createStrictRecordingTransaction(db, [...new Set([...stagingStores, ...stores])]);
    const abort = () => {
      try {
        tx.abort();
      } catch {
        // The commit may already be durable.
      }
    };
    void tx.done.catch(() => undefined);
    permit.signal.addEventListener('abort', abort, { once: true });
    try {
      const result = await work(tx);
      permit.assertCurrent();
      await tx.done;
      return result;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    } finally {
      permit.signal.removeEventListener('abort', abort);
    }
  });
}

const progress = z.strictObject({
  id: z.string(),
  kind: z.literal('recording-set'),
  version: z.uuidv4(),
  createdAt: z.int().nonnegative(),
  updatedAt: z.int().nonnegative(),
  expiresAt: z.int().nonnegative(),
  metadata: z.strictObject({}),
});

type Progress = z.infer<typeof progress>;
export interface SetTransfer {
  delivery: SetDelivery;
  claim: Extract<SetClaim, { stage: 'pending' }>;
  progress: Progress;
}

function temporaryId(binding: string) {
  return 'set/' + binding;
}

function updatedProgress(id: string, createdAt: number): Progress {
  const now = Date.now();
  return {
    id,
    kind: 'recording-set',
    version: crypto.randomUUID(),
    createdAt,
    updatedAt: now,
    expiresAt: now + 86_400_000,
    metadata: {},
  };
}

async function reserve(tx: Tx, delivery: SetDelivery, acceptId: string | null): Promise<SetClaim> {
  const identities = tx.objectStore(IDENTITIES);
  const key = setIdentityKey(delivery.binding);
  const existing = readSetClaim(await identities.get(key), delivery.binding);
  if (existing) {
    if (
      existing.stage === 'retired' ||
      existing.manifestSha256 !== delivery.manifestSha256 ||
      (acceptId !== existing.acceptId &&
        (acceptId !== null || existing.stage !== 'pending' || existing.received))
    )
      return conflict();
    return existing;
  }
  if (acceptId !== null) return conflict();
  if (delivery.manifest.chunkBytes !== delivery.negotiatedChunkBytes)
    throw new SetRefusal('malformed-message');
  const claim: SetTransfer['claim'] = {
    key,
    stage: 'pending',
    received: false,
    manifestSha256: delivery.manifestSha256,
    createdAt: Date.now(),
    acceptId: randomSetKey(),
    groupId: crypto.randomUUID(),
    projectId: 'recording:quick-project:' + crypto.randomUUID(),
  };
  for (const id of delivery.recordingIds) {
    const mediaId = createRecordingMediaId(id);
    if (
      (await tx.objectStore(SESSIONS).getKey(id)) !== undefined ||
      (await tx.objectStore(STORE_NAME).getKey(id)) !== undefined ||
      (await tx.objectStore(MEDIA_LIBRARY_STORE).getKey(mediaId)) !== undefined ||
      (await readVideoReviewIdentity(tx, 'original', mediaId)) !== null ||
      (await identities.getKey(setMemberKey(id))) !== undefined
    )
      return conflict();
    await identities.add({ key: setMemberKey(id), binding: delivery.binding });
  }
  await identities.add(claim);
  return claim;
}

/** Refresh the compare-and-swap token for every authorized offer, including after staging expiry. */
export async function beginRecordingSet(
  delivery: SetDelivery,
  acceptId: string | null,
  permit: SetPermit
): Promise<SetTransfer | SetPublication> {
  return writeRecordingSet(permit, [STORE_NAME, MEDIA_LIBRARY_STORE], async (tx) => {
    const claim = await reserve(tx, delivery, acceptId);
    if (claim.stage === 'published') return claim;
    const id = temporaryId(delivery.binding);
    const session = updatedProgress(id, claim.createdAt);
    await tx.objectStore(SESSIONS).put(session);
    return { delivery, claim, progress: session };
  });
}

async function currentTransfer(tx: Tx, transfer: SetTransfer) {
  const { claim, delivery } = transfer;
  const raw: unknown = await tx.objectStore(IDENTITIES).get(claim.key);
  const current = readSetClaim(raw, delivery.binding);
  const stored = progress.safeParse(await tx.objectStore(SESSIONS).get(transfer.progress.id));
  if (
    current?.stage !== 'pending' ||
    current.acceptId !== claim.acceptId ||
    current.manifestSha256 !== delivery.manifestSha256 ||
    current.projectId !== claim.projectId ||
    current.groupId !== claim.groupId ||
    current.createdAt !== claim.createdAt ||
    current.received !== claim.received ||
    !stored.success ||
    stored.data.version !== transfer.progress.version ||
    stored.data.expiresAt <= Date.now()
  )
    conflict();
}

export function setPart(delivery: SetDelivery, ordinal: number) {
  let index = ordinal;
  let remaining = delivery.totalBytes;
  for (const member of delivery.manifest.members) {
    if (index < member.chunkCount) {
      const offset = index * delivery.manifest.chunkBytes;
      return {
        ordinal,
        key: member.key,
        chunkIndex: index,
        chunkByteOffset: offset,
        remainingBytes: remaining - offset,
        chunkRawBytes: Math.min(delivery.manifest.chunkBytes, member.totalBytes - offset),
      };
    }
    index -= member.chunkCount;
    remaining -= member.totalBytes;
  }
  return null;
}

const storedPart = z.strictObject({
  sessionId: z.string(),
  chunkIndex: z.int().nonnegative(),
  sha256: z.string().refine(isSetDigest),
  blob: z.instanceof(Blob),
});

/** A single global ordinal keeps all members under the TTL owner's exact session key. */
export async function readSetPart(
  transfer: SetTransfer,
  ordinal: number,
  permit: SetPermit
): Promise<Blob | null> {
  const part = setPart(transfer.delivery, ordinal);
  if (!part) return null;
  const db = await initDB();
  permit.assertCurrent();
  const saved = storedPart.safeParse(await db.get(CHUNKS, [transfer.progress.id, ordinal]));
  if (!saved.success || saved.data.blob.size !== part.chunkRawBytes) return null;
  const hash = await hashResidencyBlob(saved.data.blob, () => permit.assertCurrent());
  return saved.data.sha256 === hash ? saved.data.blob : null;
}

export async function saveSetPart(
  transfer: SetTransfer,
  ordinal: number,
  blob: Blob,
  hash: string,
  permit: SetPermit
): Promise<SetTransfer> {
  const part = setPart(transfer.delivery, ordinal);
  if (
    !part ||
    part.chunkRawBytes !== blob.size ||
    (await hashResidencyBlob(blob, () => permit.assertCurrent())) !== hash
  )
    throw new SetRefusal('hash-mismatch');
  return writeRecordingSet(permit, [], async (tx) => {
    await currentTransfer(tx, transfer);
    const { claim, progress: previous } = transfer;
    const next = updatedProgress(previous.id, previous.createdAt);
    const received = { ...claim, received: true };
    if (!claim.received) await tx.objectStore(IDENTITIES).put(received);
    await tx.objectStore(CHUNKS).put({
      sessionId: next.id,
      chunkIndex: ordinal,
      sha256: hash,
      blob,
    });
    await tx.objectStore(SESSIONS).put(next);
    return { delivery: transfer.delivery, claim: received, progress: next };
  });
}

/** A set of individually valid chunks can still disagree with its member digest. */
export async function invalidateSetMember(
  transfer: SetTransfer,
  first: number,
  count: number,
  permit: SetPermit
) {
  await writeRecordingSet(permit, [], async (tx) => {
    await currentTransfer(tx, transfer);
    const { id, createdAt } = transfer.progress;
    await tx.objectStore(CHUNKS).delete(IDBKeyRange.bound([id, first], [id, first + count - 1]));
    await tx.objectStore(SESSIONS).put(updatedProgress(id, createdAt));
  });
}

async function clearStaging(tx: Tx, binding: string) {
  const sessionId = temporaryId(binding);
  await tx.objectStore(SESSIONS).delete(sessionId);
  await tx
    .objectStore(CHUNKS)
    .delete(IDBKeyRange.bound([sessionId, 0], [sessionId, Number.MAX_SAFE_INTEGER]));
}

export async function finishRecordingSet(
  tx: Tx,
  transfer: SetTransfer,
  generation: string,
  assetIds: string[]
): Promise<SetPublication> {
  await currentTransfer(tx, transfer);
  const { key, manifestSha256, acceptId, createdAt, projectId, groupId } = transfer.claim;
  const { delivery } = transfer;
  const historyId = delivery.historyLease ? delivery.recordingIds[0] : undefined;
  if (historyId && delivery.historyLease) {
    const { width, height, sha256 } = delivery.manifest.members[0]!;
    await tx.objectStore(SESSIONS).add({
      id: historyId,
      kind: 'recording-set-history',
      binding: delivery.binding,
      controllerLeaseId: delivery.historyLease,
      sha256,
      createdAt,
      updatedAt: Math.max(createdAt, Date.now()),
      expiresAt: Number.MAX_SAFE_INTEGER,
      metadata: { width, height, openEditor: false },
    });
  }
  const saved: SetPublication = {
    ...(historyId ? { historyId } : {}),
    key,
    manifestSha256,
    acceptId,
    createdAt,
    projectId,
    groupId,
    stage: 'published',
    generation,
    assetIds,
  };
  readSetClaim(saved, transfer.delivery.binding);
  await tx.objectStore(IDENTITIES).put(saved);
  await clearStaging(tx, transfer.delivery.binding);
  return saved;
}

export function withdrawRecordingSet(
  binding: string,
  manifestSha256: string,
  acceptId: string | null,
  permit: SetPermit
) {
  const stores = [
    RECORDING_CURSOR_TRAJECTORIES_STORE,
    RECORDING_CURSOR_BLOCKS_STORE,
    RECORDING_EVENTS_STORE,
  ];
  return writeRecordingSet(permit, stores, async (tx) => {
    const key = setIdentityKey(binding);
    const store = tx.objectStore(IDENTITIES);
    const claim = readSetClaim(await store.get(key), binding);
    if (claim?.stage === 'retired') return;
    if (
      claim &&
      (claim.manifestSha256 !== manifestSha256 ||
        (claim.acceptId !== acceptId &&
          (acceptId !== null || claim.stage !== 'pending' || claim.received)))
    )
      return;
    if (!claim && acceptId !== null) return;
    if (claim?.stage === 'published' && claim.historyId) {
      const row: unknown = await tx.objectStore(SESSIONS).get(claim.historyId);
      if (
        isNativeRecordingHistoryParent(row) &&
        row.kind === 'recording-set-history' &&
        row['binding'] === binding &&
        row.id === claim.historyId
      ) {
        await retireNativeRecordingHistoryInTransaction(tx, row.id);
        await tx.objectStore(SESSIONS).delete(row.id);
      }
    }
    await store.put({ key, stage: 'retired' });
    await clearStaging(tx, binding);
  });
}
