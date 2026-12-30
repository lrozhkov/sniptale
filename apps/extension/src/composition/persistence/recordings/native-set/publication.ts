import { createRecordingMediaId } from '../../../../features/media-hub/media-id';
import { sameReviewValue } from '../../../../features/video/review/history-value';
import { recordingSetSequence } from '../../../../features/video/review/montage/recording-set';
import { parseAssetOwner, parseAssetRef, type AssetRef } from '../../assets';
import { runWithAssetResourceRead } from '../../assets/resource-sessions';
import {
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  initDB,
  MEDIA_LIBRARY_STORE,
  STORE_NAME,
  VIDEO_REVIEW_IDENTITIES_STORE as IDENTITIES,
} from '../../infrastructure/indexed-db/core';
import { readUntilIndexedDbTransactionEnds } from '../../infrastructure/indexed-db/transaction';
import { createLibraryLifecycle } from '../../library-lifecycle/contracts';
import { parseMediaLibraryEntry } from '../../media-library/read-guards';
import { readVideoReviewIdentity } from '../../review-workspaces/identity';
import {
  assertRecordingSetWorkspace,
  createRecordingSetWorkspace,
} from '../../review-workspaces/store';
import {
  REVIEW_WORKSPACE_WRITE_STORES,
  type ReviewWorkspaceTransaction,
} from '../../review-workspaces/write-transaction';
import {
  addRecordingSetOriginal,
  RECORDING_ASSET_OWNER_KIND,
  RECORDING_ASSET_ROLE,
} from '../asset-publication';
import type { NativeSetHistoryScope } from '../native-history/contracts';
import { parseRecordingEntry } from '../index.guards';
import { verifiedSetFile, withRecordingSetAssets } from './assets';
import {
  readSetClaim,
  setMemberKey,
  SetRefusal,
  type SetClaim,
  type SetDelivery,
  type SetPublication,
} from './identity';
import { finishRecordingSet, writeRecordingSet, type SetPermit, type SetTransfer } from './pending';

function requireCurrent(value: unknown): asserts value {
  if (!value) throw new SetRefusal('duplicate-or-replay');
}

async function assertOriginalLifetime(
  tx: ReviewWorkspaceTransaction,
  delivery: SetDelivery,
  id: string
) {
  const key = setMemberKey(id);
  const marker: unknown = await tx.objectStore(IDENTITIES).get(key);
  requireCurrent(
    sameReviewValue(marker, { key, binding: delivery.binding }) &&
      (await readVideoReviewIdentity(tx, 'original', createRecordingMediaId(id))) === null
  );
}

function original(delivery: SetDelivery, claim: SetClaim, order: number, ref: AssetRef) {
  const member = delivery.manifest.members[order]!;
  const { width, height, fileDurationUs, totalBytes } = member;
  const id = delivery.recordingIds[order]!;
  const camera = member.role === 'camera';
  const startedAt = member.runs[0]![0] / 1_000_000;
  const duration = fileDurationUs / 1_000_000;
  const { assetId } = ref;
  const { groupId, createdAt } = claim;
  const facts = { assetId, mimeType: 'video/mp4', size: totalBytes };
  const entry = {
    ...facts,
    id,
    createdAt,
    lifecycle: createLibraryLifecycle('library', createdAt),
    filename: 'Sniptale-' + groupId + '-' + (order + 1) + '.mp4',
    mediaMetadata: { kind: 'video' as const, width, height, duration },
    recordingGroup: {
      groupId,
      order,
      startedAt,
      dimensions: { width, height },
      sourceLabel: null,
      role: camera ? ('webcam' as const) : ('display' as const),
    },
  };
  const source = {
    ...facts,
    width,
    height,
    duration,
    id,
    mediaId: createRecordingMediaId(id),
    hasAudio: member.audio === 'aac',
    recording: {
      groupId,
      id,
      startedAt,
      role: camera ? ('camera' as const) : ('display' as const),
    },
  };
  return { entry, layer: { source, runs: member.runs, audioRuns: member.audioRuns } };
}

/** No independent recovery writer can publish the files without the whole workspace. */
export function publishRecordingSet(
  transfer: SetTransfer,
  permit: SetPermit,
  inspect: Parameters<typeof withRecordingSetAssets>[2]
) {
  const { delivery, claim } = transfer;
  return withRecordingSetAssets(transfer, permit, inspect, (assets) => {
    const originals = assets.map(({ ref, mimeType }, order) => {
      const item = original(delivery, claim, order, ref);
      // Workspace identity includes the measured codec parameters. Library assets keep the container MIME.
      item.layer.source.mimeType = mimeType;
      return item;
    });
    const sequence = recordingSetSequence(
      originals.map(({ layer }) => layer),
      delivery.manifest.durationUs,
      () => crypto.randomUUID()
    );
    return writeRecordingSet(permit, REVIEW_WORKSPACE_WRITE_STORES, async (tx) => {
      for (const [order, { entry }] of originals.entries()) {
        await assertOriginalLifetime(tx, delivery, entry.id);
        await addRecordingSetOriginal(tx, entry, assets[order]!.ref, claim.groupId);
      }
      const generation = await createRecordingSetWorkspace(
        tx,
        claim.projectId,
        sequence,
        claim.createdAt
      );
      return finishRecordingSet(
        tx,
        transfer,
        generation,
        assets.map(({ ref }) => ref.assetId)
      );
    });
  });
}

async function readOriginal(
  tx: ReviewWorkspaceTransaction,
  delivery: SetDelivery,
  claim: SetPublication,
  order: number
): Promise<AssetRef> {
  const id = delivery.recordingIds[order]!;
  await assertOriginalLifetime(tx, delivery, id);
  const assetId = claim.assetIds[order]!;
  const ref = parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(assetId));
  const owner = parseAssetOwner(
    await tx
      .objectStore(ASSET_OWNERS_STORE)
      .get([RECORDING_ASSET_OWNER_KIND, id, RECORDING_ASSET_ROLE])
  );
  const member = delivery.manifest.members[order]!;
  requireCurrent(
    owner?.assetId === assetId &&
      owner.ownerId === id &&
      owner.ownerKind === RECORDING_ASSET_OWNER_KIND &&
      owner.role === RECORDING_ASSET_ROLE &&
      ref?.assetId === assetId &&
      ref.mimeType === 'video/mp4' &&
      ref.size === member.totalBytes &&
      ref.sha256 === member.sha256
  );
  const recording = parseRecordingEntry(await tx.objectStore(STORE_NAME).get(id));
  const mediaId = createRecordingMediaId(id);
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
  const { entry } = original(delivery, claim, order, ref);
  requireCurrent(
    recording?.id === id &&
      recording.assetId === assetId &&
      recording.createdAt === claim.createdAt &&
      recording.size === ref.size &&
      recording.mimeType === ref.mimeType &&
      recording.lifecycle?.storageClass === 'library' &&
      recording.lifecycle.trashedAt === undefined &&
      media?.id === mediaId &&
      media.kind === 'video' &&
      media.savedIndependently !== false &&
      media.source.kind === 'recording' &&
      media.source.recordingId === id &&
      media.createdAt === claim.createdAt &&
      media.size === ref.size &&
      media.mimeType === ref.mimeType &&
      media.lifecycle?.storageClass === 'library' &&
      media.lifecycle.trashedAt === undefined &&
      sameReviewValue(recording.recordingGroup, entry.recordingGroup) &&
      sameReviewValue(media.recordingGroup, entry.recordingGroup)
  );
  return ref;
}

async function publicationRefs(
  tx: ReviewWorkspaceTransaction,
  delivery: SetDelivery,
  claim: SetPublication
) {
  const stored = readSetClaim(await tx.objectStore(IDENTITIES).get(claim.key), delivery.binding);
  requireCurrent(
    stored?.stage === 'published' &&
      sameReviewValue(stored, claim) &&
      stored.manifestSha256 === delivery.manifestSha256 &&
      stored.assetIds.length === delivery.manifest.members.length
  );
  await assertRecordingSetWorkspace(tx, claim.projectId, claim.generation);
  const refs: AssetRef[] = [];
  for (let order = 0; order < claim.assetIds.length; order++)
    refs.push(await readOriginal(tx, delivery, claim, order));
  return refs;
}

/** The live history owner rechecks the same publication inside its own commit. */
export function recordingSetHistoryScope(
  delivery: SetDelivery,
  claim: SetPublication,
  permit: SetPermit
): NativeSetHistoryScope {
  const { cursor, events, members } = delivery.manifest;
  const { historyLease, binding } = delivery;
  const { historyId } = claim;
  requireCurrent(
    historyLease && historyId && historyId === delivery.recordingIds[0] && (cursor || events)
  );
  const { width, height, sha256 } = members[0]!;
  return {
    binding,
    offer: {
      recordingId: historyId,
      controllerLeaseId: historyLease,
      videoSha256: sha256,
      width,
      height,
      ...(cursor ? { cursorTrajectory: cursor } : {}),
      ...(events ? { recordingEvents: events } : {}),
    },
    stores: REVIEW_WORKSPACE_WRITE_STORES,
    signal: permit.signal,
    assertCurrent: permit.assertCurrent,
    async check(tx) {
      permit.assertCurrent();
      await publicationRefs(tx, delivery, claim);
      permit.assertCurrent();
    },
  };
}

async function readPublication<T>(
  delivery: SetDelivery,
  claim: SetPublication,
  permit: SetPermit,
  accept: (refs: AssetRef[]) => T
): Promise<T> {
  const db = await initDB();
  await permit.verify();
  const tx = db.transaction(REVIEW_WORKSPACE_WRITE_STORES, 'readonly');
  return readUntilIndexedDbTransactionEnds(tx, async () => {
    const refs = await publicationRefs(tx, delivery, claim);
    permit.assertCurrent();
    return accept(refs);
  });
}

/** Send only within a final read of the accepted lifetimes. No new video receipt is issued. */
export function dispatchSetHistory(
  delivery: SetDelivery,
  claim: SetPublication,
  permit: SetPermit,
  send: () => void
) {
  return readPublication(delivery, claim, permit, send);
}

/** Hand the receipt to the port while the final read still excludes deletion and replacement. */
export async function dispatchSetReceipt(
  delivery: SetDelivery,
  claim: SetPublication,
  permit: SetPermit,
  send: () => void
) {
  await runWithAssetResourceRead(async () => {
    const verified = await readPublication(delivery, claim, permit, (refs) => refs);
    for (const [index, ref] of verified.entries()) {
      await verifiedSetFile(ref, delivery.manifest.members[index]!, permit);
    }
    await readPublication(delivery, claim, permit, (refs) => {
      requireCurrent(sameReviewValue(verified, refs));
      send();
    });
  });
}
