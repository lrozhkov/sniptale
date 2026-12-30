import type { IDBPDatabase } from 'idb';
import { collectTemplateFontReferences } from '../annotation-text-templates/font-references';
import { parseArchiveRestoreSession, parsePhysicalDeleteAssetOperation } from '../assets/guards';
import { buildPhysicalDeleteOperation } from '../assets/operations';
import {
  ASSET_RETENTION_STORES,
  collectTargetAssetSnapshotInTransaction,
} from '../assets/retention-index';
import { prepareImageFontReferences } from '../image-workspaces/font-references';
import {
  capturePreparedDatabase,
  type IndexedDbWriteTransaction,
} from '../infrastructure/indexed-db/core';
import * as stores from '../infrastructure/indexed-db/core.stores';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import {
  isActivePersistenceMutationPermit,
  type PersistenceMutationPermit,
} from '../infrastructure/mutation-barrier';
import { prepareNativeFontReferences } from '../projects/font-references';
import { collectReviewFontReferences } from '../review-workspaces/font-references';
import { collectScenarioFontReferences } from '../scenario/font-references';
import { assertSyncFontCleanupSafe } from '../sync-capture/font-references';
import {
  COLLECTION_KEY,
  collectionRevision,
  FONT_OWNER,
  parseFontRecord,
  type FontRecord,
} from './contracts';

const sources = [
  ...ASSET_RETENTION_STORES,
  stores.SCENARIO_PROJECTS_STORE,
  stores.SCENARIO_PROJECT_HISTORY_STORE,
  stores.SCENARIO_PROJECT_UNITS_STORE,
  stores.VIDEO_WORKSPACES_STORE,
  stores.VIDEO_WORKSPACE_HISTORY_STORE,
  stores.VIDEO_WORKSPACE_DRAFTS_STORE,
  stores.PROJECT_EXPORT_INPUTS_STORE,
  stores.FRAME_ANNOTATION_RASTER_JOBS_STORE,
  stores.EDITOR_CUSTOM_SHAPES_STORE,
];

async function releasableFonts(
  tx: IndexedDbWriteTransaction,
  candidates: FontRecord[],
  retained: Set<string>,
  signal?: AbortSignal
) {
  const library = tx.objectStore(stores.FONT_LIBRARY_STORE);
  collectionRevision(await library.get(COLLECTION_KEY));
  const unused: FontRecord[] = [];
  for (const candidate of candidates) {
    if (retained.has(candidate.key)) continue;
    const row = parseFontRecord(await library.get(candidate.key));
    if (
      row?.retired &&
      row.key === candidate.key &&
      row.incarnation === candidate.incarnation &&
      row.assetId === candidate.assetId
    )
      unused.push(row);
  }
  const snapshot = await collectTargetAssetSnapshotInTransaction(
    tx,
    unused.map((row) => row.assetId),
    signal
  );
  if (!snapshot.authorityValid) return [];
  return unused.filter(({ assetId, key }) => {
    const actual = snapshot.owners.filter((owner) => owner.assetId === assetId);
    const expected = snapshot.expectedOwners.filter((owner) => owner.assetId === assetId);
    return (
      actual.length === 1 &&
      expected.length === 1 &&
      [...actual, ...expected].every(
        (owner) => owner.ownerKind === FONT_OWNER && owner.ownerId === key && owner.role === 'body'
      ) &&
      snapshot.refs.some(
        (ref) => ref.assetId === assetId && ref.mimeType === 'application/octet-stream'
      ) &&
      !snapshot.protectedRollbackAssetIds.has(assetId) &&
      !snapshot.protectedSyncCaptureAssetIds.has(assetId)
    );
  });
}

async function releaseUnused(
  tx: IndexedDbWriteTransaction,
  candidates: FontRecord[],
  retained: Set<string>,
  signal?: AbortSignal
) {
  const unused = await releasableFonts(tx, candidates, retained, signal);
  if (!unused.length) return;
  signal?.throwIfAborted();
  const library = tx.objectStore(stores.FONT_LIBRARY_STORE);
  const owners = tx.objectStore(stores.ASSET_OWNERS_STORE);
  const refs = tx.objectStore(stores.ASSET_REFS_STORE);
  for (const row of unused) {
    await library.delete(row.key);
    await library.delete('star:' + row.key);
    await owners.delete([FONT_OWNER, row.key, 'body']);
    await refs.delete(row.assetId);
  }
  const operation = buildPhysicalDeleteOperation(unused.map((row) => row.assetId));
  await tx.objectStore(stores.ASSET_OPERATIONS_STORE).add(operation);
  await library.put({ key: COLLECTION_KEY, revision: crypto.randomUUID() });
  return operation;
}

// Read immutable history outside the writer gate. Only IDB requests may suspend the final transaction.
export async function prepareFontRetention(db: IDBPDatabase, signal?: AbortSignal) {
  const images = await prepareImageFontReferences(db, signal);
  const native = await prepareNativeFontReferences(db, signal);
  return async (candidates: FontRecord[], permit: PersistenceMutationPermit) => {
    if (db !== capturePreparedDatabase()) return;
    if (!isActivePersistenceMutationPermit(permit))
      throw new Error('Inactive font cleanup permit.');
    const retained = new Set<string>();
    await collectTemplateFontReferences(retained);
    signal?.throwIfAborted();
    if (!isActivePersistenceMutationPermit(permit))
      throw new Error('Inactive font cleanup permit.');
    const tx = db.transaction(sources, 'readwrite');
    try {
      // Restore journals can still publish or roll back an entire document.
      let cursor = await tx.objectStore(stores.ASSET_OPERATIONS_STORE).openCursor();
      while (cursor) {
        const archive = parseArchiveRestoreSession(cursor.value);
        if (
          archive ? archive.status === 'pending' : !parsePhysicalDeleteAssetOperation(cursor.value)
        )
          throw new Error('Unresolved restore operation.');
        cursor = await cursor.continue();
      }
      await assertSyncFontCleanupSafe(tx);
      await images(tx, retained);
      await native(tx, retained);
      await collectReviewFontReferences(tx, retained);
      await collectScenarioFontReferences(tx, retained);
      const operation = await releaseUnused(tx, candidates, retained, signal);
      signal?.throwIfAborted();
      await tx.done;
      return operation;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  };
}
