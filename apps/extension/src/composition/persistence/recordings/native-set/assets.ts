import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { RecordingSetMember } from '../../../../contracts/native-app/recording-set-manifest';
import {
  assertAssetWriteAdmission,
  createAssetObjectWriter,
  discardPreparedAsset,
  readAssetFile,
  releaseAssetReadyProtection,
  settleAssetWritingMarkers,
  type AssetRef,
} from '../../assets';
import { hashResidencyBlob } from '../../assets/opfs-residency';
import { runWithAssetResourceRead } from '../../assets/resource-sessions';
import { ASSET_REFS_STORE, initDB } from '../../infrastructure/indexed-db/core';
import { runWithDurableAssetLifecycleLock } from '../../infrastructure/mutation-barrier';
import { SetRefusal } from './identity';
import { invalidateSetMember, readSetPart, type SetPermit, type SetTransfer } from './pending';

type Inspect = (file: File, member: RecordingSetMember, signal: AbortSignal) => Promise<string>;

export async function verifiedSetFile(
  ref: AssetRef,
  member: RecordingSetMember,
  permit: SetPermit
) {
  permit.assertCurrent();
  const file = await readAssetFile(ref, 'source.mp4');
  if (
    file.size !== member.totalBytes ||
    (await hashResidencyBlob(file, () => permit.assertCurrent())) !== member.sha256
  )
    throw new SetRefusal('hash-mismatch');
  const current = await readAssetFile(ref, 'source.mp4');
  if (current.lastModified !== file.lastModified || current.size !== file.size)
    throw new SetRefusal('hash-mismatch');
  return file;
}

async function prepareOriginal(
  transfer: SetTransfer,
  member: RecordingSetMember,
  first: number,
  permit: SetPermit
) {
  const writer = await createAssetObjectWriter({ mimeType: 'video/mp4' });
  try {
    for (let i = 0; i < member.chunkCount; i++) {
      const part = await readSetPart(transfer, first + i, permit);
      if (!part) throw new SetRefusal('hash-mismatch');
      await writer.append(part);
    }
    const { ref } = await writer.finalize();
    return { ...ref, sha256: member.sha256 };
  } catch (error) {
    await writer.abort();
    throw error;
  }
}

/** Preserve valid staging on an OPFS error. Only reset a proven inconsistent member. */
async function checkStagedMember(
  transfer: SetTransfer,
  member: RecordingSetMember,
  first: number,
  permit: SetPermit
) {
  const digest = sha256.create();
  for (let i = 0; i < member.chunkCount; i++) {
    const part = await readSetPart(transfer, first + i, permit);
    if (!part) return;
    digest.update(new Uint8Array(await part.arrayBuffer()));
  }
  if (bytesToHex(digest.digest()) !== member.sha256)
    await invalidateSetMember(transfer, first, member.chunkCount, permit);
}

/** A failure after commit must never discard an already adopted file. */
async function releaseOriginal(id: string) {
  try {
    await runWithDurableAssetLifecycleLock(async () => {
      const db = await initDB();
      if ((await db.getKey(ASSET_REFS_STORE, id)) === undefined) await discardPreparedAsset(id);
    });
  } finally {
    await releaseAssetReadyProtection([id]);
  }
  await settleAssetWritingMarkers([id]);
}

/** Keep writing markers through the add-only commit. Recovery may collect orphans, never publish. */
export function withRecordingSetAssets<T>(
  transfer: SetTransfer,
  permit: SetPermit,
  inspect: Inspect,
  commit: (originals: { ref: AssetRef; mimeType: string }[]) => Promise<T>
): Promise<T> {
  return runWithAssetResourceRead(async () => {
    const refs: AssetRef[] = [];
    const originals: { ref: AssetRef; mimeType: string }[] = [];
    try {
      await assertAssetWriteAdmission(transfer.delivery.totalBytes);
      let ordinal = 0;
      for (const member of transfer.delivery.manifest.members) {
        await permit.verify();
        const ref = await prepareOriginal(transfer, member, ordinal, permit);
        refs.push(ref);
        const file = await verifiedSetFile(ref, member, permit).catch(async (error: unknown) => {
          if (error instanceof SetRefusal && error.reason === 'hash-mismatch')
            await checkStagedMember(transfer, member, ordinal, permit);
          throw error;
        });
        const mimeType = await inspect(file, member, permit.signal);
        originals.push({ ref, mimeType });
        ordinal += member.chunkCount;
      }
      return await runWithDurableAssetLifecycleLock(() => commit(originals));
    } finally {
      // A stale marker can be reconciled by the standard OPFS cleanup owner.
      await Promise.allSettled(refs.map(({ assetId }) => releaseOriginal(assetId)));
    }
  });
}
