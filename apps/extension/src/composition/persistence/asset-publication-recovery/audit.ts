import { createMaintenanceLog } from '../library-lifecycle/maintenance-log';
import { ASSET_REFS_STORE, initDB } from '../infrastructure/indexed-db/core';
import {
  deleteOrphanAssetObjectBatch,
  filterUnownedPhysicalDeleteAssetIds,
} from '../assets/operations';
import {
  deleteAssetObject,
  listAssetObjectIds,
  listReadyJournals,
  readyJournalClaimsAsset,
  listWritingAssetIds,
  runWithAssetObjectLockIfAvailable,
  type AssetOwner,
  type AssetRef,
  type ArchiveRestoreSession,
} from '../assets';
import {
  runWithDurableAssetLifecycleLock,
  tryRunWithDurableAssetLifecycleLock,
} from '../infrastructure/mutation-barrier';
import { collectDurableAssetSnapshot } from '../assets/retention-authority';
import { hasQuarantinedWebSnapshotReferences } from '../web-snapshots/retention-repair';

const maintenanceLog = createMaintenanceLog();

interface DurableAssetAuditReport {
  authorityValid: boolean;
  embeddedBinaryMetadata: string[];
  objectsWithoutAuthority: string[];
  orphanedJournals: string[];
  ownersWithoutRefs: AssetOwner[];
  ownerMetadataMismatches: AssetOwner[];
  refsWithoutObjects: AssetRef[];
  refsWithoutOwners: AssetRef[];
  unfinishedRestoreSessions: ArchiveRestoreSession[];
}

async function auditDurableAssetsWithDeferred(): Promise<{
  report: DurableAssetAuditReport;
  deferredPhysicalDeleteAssetIds: ReadonlySet<string>;
}> {
  const [snapshot, objectIds, readyJournals, writingIds] = await Promise.all([
    collectDurableAssetSnapshot(),
    listAssetObjectIds(),
    listReadyJournals(),
    listWritingAssetIds(),
  ]);
  const refsById = new Map(snapshot.refs.map((ref) => [ref.assetId, ref]));
  const objectIdSet = new Set(objectIds);
  const ownedAssetIds = new Set(snapshot.owners.map((owner) => owner.assetId));
  const actualOwnersByKey = new Map(snapshot.owners.map((owner) => [ownerKey(owner), owner]));
  const ownerMetadataMismatches = new Map<string, AssetOwner>();
  for (const owner of snapshot.owners) {
    if (snapshot.expectedOwnerAssets.get(ownerKey(owner)) !== owner.assetId) {
      ownerMetadataMismatches.set(`${ownerKey(owner)}\u0000${owner.assetId}`, owner);
    }
  }
  for (const expected of snapshot.expectedOwners) {
    const actual = actualOwnersByKey.get(ownerKey(expected));
    if (actual?.assetId !== expected.assetId) {
      ownerMetadataMismatches.set(`${ownerKey(expected)}\u0000${expected.assetId}`, expected);
    }
  }
  const protectedIds = new Set([
    ...snapshot.owners.map((owner) => owner.assetId),
    ...snapshot.expectedOwners.map((owner) => owner.assetId),
    ...snapshot.protectedRollbackAssetIds,
    ...writingIds,
    ...readyJournals.flatMap((journal) => journal.assetRefs.map((ref) => ref.assetId)),
  ]);
  return {
    deferredPhysicalDeleteAssetIds: snapshot.deferredPhysicalDeleteAssetIds ?? new Set<string>(),
    report: {
      authorityValid: snapshot.authorityValid,
      embeddedBinaryMetadata: snapshot.embeddedBinaryMetadata,
      objectsWithoutAuthority: objectIds.filter(
        (assetId) =>
          snapshot.authorityValid &&
          !refsById.has(assetId) &&
          !protectedIds.has(assetId) &&
          !readyJournals.some((journal) => readyJournalClaimsAsset(journal, assetId))
      ),
      ownersWithoutRefs: snapshot.owners.filter((owner) => !refsById.has(owner.assetId)),
      ownerMetadataMismatches: [...ownerMetadataMismatches.values()],
      orphanedJournals: readyJournals
        .filter(
          (journal) =>
            journal.operationId !== undefined && !snapshot.operationIds.has(journal.operationId)
        )
        .map((journal) => journal.journalId),
      refsWithoutObjects: snapshot.refs.filter((ref) => !objectIdSet.has(ref.assetId)),
      refsWithoutOwners: snapshot.refs.filter((ref) => !ownedAssetIds.has(ref.assetId)),
      unfinishedRestoreSessions: snapshot.archiveSessions.filter(
        (session) => session.status === 'pending'
      ),
    },
  };
}

export async function auditDurableAssets(): Promise<DurableAssetAuditReport> {
  return (await auditDurableAssetsWithDeferred()).report;
}

export async function collectOrphanAssetObjects(): Promise<DurableAssetAuditReport> {
  return runWithDurableAssetLifecycleLock(collectOrphanAssetObjectsUnderLock);
}

async function collectOrphanAssetObjectsUnderLock(): Promise<DurableAssetAuditReport> {
  const { report, deferredPhysicalDeleteAssetIds } = await auditDurableAssetsWithDeferred();
  if (!report.authorityValid) return report;
  for (const assetId of report.objectsWithoutAuthority) {
    if (deferredPhysicalDeleteAssetIds.has(assetId)) continue;
    await runWithAssetObjectLockIfAvailable(assetId, async () => {
      if (await isStillOrphanAssetObject(assetId)) await deleteAssetObject(assetId);
    });
  }
  return report;
}

async function isStillOrphanAssetObject(assetId: string): Promise<boolean> {
  const snapshot = await collectDurableAssetSnapshot();
  if (
    !snapshot.authorityValid ||
    snapshot.refs.some((ref) => ref.assetId === assetId) ||
    snapshot.owners.some((owner) => owner.assetId === assetId) ||
    snapshot.expectedOwners.some((owner) => owner.assetId === assetId) ||
    snapshot.protectedRollbackAssetIds.has(assetId) ||
    snapshot.deferredPhysicalDeleteAssetIds?.has(assetId)
  )
    return false;
  const [readyJournals, writingIds] = await Promise.all([
    listReadyJournals(),
    listWritingAssetIds(),
  ]);
  return (
    !writingIds.includes(assetId) &&
    !readyJournals.some((journal) => readyJournalClaimsAsset(journal, assetId))
  );
}

function ownerKey(owner: AssetOwner): string {
  return `${owner.ownerKind}\u0000${owner.ownerId}\u0000${owner.role}`;
}

/** Discover candidates by IDs only; no domain document is parsed unless a candidate exists. */
export async function collectOrphanAssetObjectsDuringIdle(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  const db = await initDB();
  if ((await hasQuarantinedWebSnapshotReferences(db)) || signal.aborted) return;
  const [refs, objects] = await Promise.all([
    db.getAllKeys(ASSET_REFS_STORE),
    listAssetObjectIds(),
  ]);
  if (signal.aborted) return;
  const referenced = new Set(refs);
  let unretained = objects.filter((id) => !referenced.has(id));
  if (unretained.length > 0) {
    const [writing, journals] = await Promise.all([listWritingAssetIds(), listReadyJournals()]);
    const writingIds = new Set(writing);
    unretained = unretained.filter(
      (id) =>
        !writingIds.has(id) && !journals.some((journal) => readyJournalClaimsAsset(journal, id))
    );
  }
  if (signal.aborted) return;
  if (!unretained.length) {
    void maintenanceLog.append({ operation: 'orphans', code: 'empty' });
    return;
  }
  const candidates = await filterUnownedPhysicalDeleteAssetIds(db, unretained, signal, 32);
  if (signal.aborted) return;
  if (!candidates.length) {
    void maintenanceLog.append({ operation: 'orphans', code: 'empty' });
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  if (signal.aborted) return;
  let acquired = false;
  await tryRunWithDurableAssetLifecycleLock(async (permit) => {
    acquired = true;
    await withAvailableObjectLocks(candidates, signal, (locked) => {
      if (locked.length < candidates.length)
        void maintenanceLog.append({
          operation: 'orphans',
          code: 'busy',
          counts: { retained: candidates.length - locked.length },
        });
      return deleteOrphanAssetObjectBatch(locked, signal, permit);
    });
  });
  if (!acquired)
    void maintenanceLog.append({
      operation: 'orphans',
      code: 'busy',
      counts: { candidates: candidates.length },
    });
}

/** Keep each available writer lock through the single batch validation and physical deletion. */
async function withAvailableObjectLocks(
  candidates: readonly string[],
  signal: AbortSignal,
  operation: (locked: readonly string[]) => Promise<void>
): Promise<void> {
  const locked: string[] = [];
  const acquire = async (index: number): Promise<void> => {
    if (signal.aborted) return;
    const id = candidates[index];
    if (id === undefined) return operation(locked);
    let acquired = false;
    await runWithAssetObjectLockIfAvailable(id, async () => {
      acquired = true;
      locked.push(id);
      await acquire(index + 1);
    });
    if (!acquired) await acquire(index + 1);
  };
  await acquire(0);
}
