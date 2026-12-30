import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { FONT_FILE_LIMIT, fontDigest, type FontMetadata } from '../../../features/fonts/types';
import { capturePreparedDatabase, initDB } from '../infrastructure/indexed-db/core';
import {
  ASSET_OPERATIONS_STORE,
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  FONT_LIBRARY_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import {
  runWithDurableAssetLifecycleLock,
  runWithPersistenceMutationTransition,
  type PersistenceMutationTransitionPermit,
} from '../infrastructure/mutation-barrier';
import {
  createAssetPublicationJournal,
  publishReadyJournalWithRetry,
  SupersededAssetPublicationError,
} from '../assets/publication';
import { discardPreparedAsset, readAssetFile, writeBlobToAsset } from '../assets/opfs-store';
import { buildPhysicalDeleteOperation } from '../assets/operations';
import { parseAssetOwner, parseAssetRef } from '../assets/guards';
import type { AssetPublicationAdapter, AssetReadyJournal } from '../assets/contracts';
import {
  COLLECTION_KEY,
  collectionRevision,
  FONT_OWNER,
  parseFontRecord,
  type FontRecord,
} from './contracts';

const stores = [FONT_LIBRARY_STORE, ASSET_REFS_STORE, ASSET_OWNERS_STORE];
const mime = 'application/octet-stream';

async function readVerifiedFont(row: FontRecord, value: unknown) {
  const ref = parseAssetRef(value);
  if (!ref || ref.assetId !== row.assetId || ref.mimeType !== mime || ref.size > FONT_FILE_LIMIT)
    throw new Error('Invalid font asset.');
  const file = await readAssetFile(ref, FONT_OWNER);
  if (file.size !== ref.size) throw new Error('Invalid font size.');
  const bytes = await file.arrayBuffer();
  if (row.key !== 'face-file-' + (await fontDigest(bytes))) throw new Error('Changed font asset.');
  return { row, bytes };
}

export async function readFontAsset(id: LibraryFont) {
  const db = await initDB();
  const tx = db.transaction(stores, 'readonly');
  const row = parseFontRecord(await tx.objectStore(FONT_LIBRARY_STORE).get(id));
  const owner = parseAssetOwner(
    await tx.objectStore(ASSET_OWNERS_STORE).get([FONT_OWNER, id, 'body'])
  );
  const ref: unknown = row && (await tx.objectStore(ASSET_REFS_STORE).get(row.assetId));
  await tx.done;
  if (!row || row.key !== id || !owner || owner.assetId !== row.assetId)
    throw new Error('Missing font asset.');
  return readVerifiedFont(row, ref);
}

async function commitFont(journal: AssetReadyJournal) {
  const row = parseFontRecord(journal.payload);
  const ref = parseAssetRef(journal.assetRefs[0]);
  if (!row || !ref || journal.assetRefs.length !== 1 || row.retired || row.license)
    throw new Error('Invalid font publication.');
  await readVerifiedFont(row, ref);
  await runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction([...stores, ASSET_OPERATIONS_STORE], 'readwrite');
    try {
      const library = tx.objectStore(FONT_LIBRARY_STORE);
      const raw: unknown = await library.get(row.key);
      const current = parseFontRecord(raw);
      const replaces = 'replaces' in row ? row.replaces : undefined;
      const replay = current?.incarnation === row.incarnation && current.assetId === row.assetId;
      if (!replay && (current?.incarnation !== replaces || (raw !== undefined && !current)))
        throw new SupersededAssetPublicationError();
      if (!current) {
        const revision = 'revision' in row ? row.revision : undefined;
        if (revision !== collectionRevision(await library.get(COLLECTION_KEY)))
          throw new SupersededAssetPublicationError();
      }
      if (current && !replay) {
        const owner = parseAssetOwner(
          await tx.objectStore(ASSET_OWNERS_STORE).get([FONT_OWNER, row.key, 'body'])
        );
        if (owner?.assetId !== current.assetId || current.assetId === row.assetId)
          throw new SupersededAssetPublicationError();
        const claims = await tx
          .objectStore(ASSET_OWNERS_STORE)
          .index('assetId')
          .count(current.assetId);
        if (claims === 1) {
          await tx.objectStore(ASSET_REFS_STORE).delete(current.assetId);
          await tx
            .objectStore(ASSET_OPERATIONS_STORE)
            .put(buildPhysicalDeleteOperation([current.assetId]));
        }
      }
      if (!replay) {
        const next: FontRecord = {
          key: row.key,
          metadata: row.metadata,
          assetId: row.assetId,
          incarnation: row.incarnation,
          license: current?.license ?? '',
          retired: false,
        };
        await library.put(next);
      }
      await tx.objectStore(ASSET_REFS_STORE).put(ref);
      await tx
        .objectStore(ASSET_OWNERS_STORE)
        .put({ ownerKind: FONT_OWNER, ownerId: row.key, role: 'body', assetId: row.assetId });
      await tx.done;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    }
  });
}

export const fontPublicationAdapter: AssetPublicationAdapter = {
  domain: FONT_OWNER,
  publish: commitFont,
};

type FontDatabase = NonNullable<ReturnType<typeof capturePreparedDatabase>>;

// The file digest is not known at the start of the command. Open the snapshot
// transaction now, and keep only the versions needed to authorize later repairs.
async function fontVersions(db: FontDatabase) {
  const tx = db.transaction(FONT_LIBRARY_STORE, 'readonly');
  const records: Promise<unknown[]> = tx.store.getAll(
    IDBKeyRange.bound('face-file-', 'face-file-\uffff')
  );
  const generation: Promise<unknown> = tx.store.get(COLLECTION_KEY);
  const [rows, revision] = await Promise.all([records, generation, tx.done]);
  const versions = new Map<LibraryFont, string>();
  for (const raw of rows) {
    const row = parseFontRecord(raw);
    if (row) versions.set(row.key, row.incarnation);
  }
  return { versions, revision: collectionRevision(revision) };
}

/** Bind all files in one picker command to the database open before the first read.
 * Erasure closes the connection in every context. A late decoder cannot reopen it.
 */
export function beginFontPublication() {
  const db = capturePreparedDatabase();
  const versions = db && fontVersions(db).catch(() => null);
  const current = () => !!db && db === capturePreparedDatabase();
  return {
    current,
    publish: (bytes: ArrayBuffer, metadata: FontMetadata) =>
      runWithPersistenceMutationTransition(async (transition) => {
        const snapshot = await versions;
        if (!db || !snapshot || !current()) throw new SupersededAssetPublicationError();
        return publishFont(db, snapshot, bytes, metadata, transition);
      }),
  };
}

async function publishFont(
  db: FontDatabase,
  snapshot: Awaited<ReturnType<typeof fontVersions>>,
  bytes: ArrayBuffer,
  metadata: FontMetadata,
  transition: PersistenceMutationTransitionPermit
) {
  const key: LibraryFont = `face-file-${await fontDigest(bytes)}`;
  const expected = snapshot.versions.get(key);
  return runWithDurableAssetLifecycleLock(async (permit) => {
    const raw: unknown = await db.get(FONT_LIBRARY_STORE, key);
    const current = parseFontRecord(raw);
    if (raw !== undefined && !current) throw new Error('Invalid font record.');
    // A replacement is published only for the same digest and observed incarnation.
    if (
      current &&
      (await readFontAsset(key).then(
        () => true,
        () => false
      ))
    ) {
      if (!current.retired) return 'duplicate' as const;
      if (expected !== current.incarnation) throw new SupersededAssetPublicationError();
      await runWithIndexedDbMutation((db) =>
        db.put(FONT_LIBRARY_STORE, {
          ...current,
          retired: false,
          incarnation: crypto.randomUUID(),
        })
      );
      return 'restored' as const;
    }
    if (
      expected !== current?.incarnation ||
      (!current &&
        snapshot.revision !== collectionRevision(await db.get(FONT_LIBRARY_STORE, COLLECTION_KEY)))
    )
      throw new SupersededAssetPublicationError();
    const prepared = await writeBlobToAsset(new Blob([bytes], { type: mime }), {
      persistenceTransitionPermit: transition,
    });
    let journal: AssetReadyJournal;
    try {
      journal = await createAssetPublicationJournal({
        assetRefs: [prepared.ref],
        domain: FONT_OWNER,
        lifecyclePermit: permit,
        payload: {
          key,
          metadata,
          assetId: prepared.ref.assetId,
          incarnation: crypto.randomUUID(),
          retired: false,
          license: '',
          ...(current ? { replaces: current.incarnation } : {}),
          ...(snapshot.revision ? { revision: snapshot.revision } : {}),
        } satisfies FontRecord & { replaces?: string; revision?: string },
      });
    } catch (error) {
      await discardPreparedAsset(prepared.ref.assetId);
      throw error;
    }
    await publishReadyJournalWithRetry(journal, commitFont, permit);
    return current ? ('restored' as const) : ('added' as const);
  });
}
