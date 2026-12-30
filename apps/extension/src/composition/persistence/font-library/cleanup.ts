import { hasReadyJournalData, readWritingAssetIds } from '../assets/opfs-store';
import { completePhysicalDeleteOperation } from '../assets/operations';
import { runWithAssetResourceRead, tryAssetResourceCleanup } from '../assets/resource-sessions';
import { capturePreparedDatabase, initDB } from '../infrastructure/indexed-db/core';
import { FONT_LIBRARY_STORE } from '../infrastructure/indexed-db/core.stores';
import {
  runWithPersistenceMutationTransition,
  tryRunWithAtomicPersistenceMutationPermit,
  tryRunWithDurableAssetLifecycleLock,
} from '../infrastructure/mutation-barrier';
import { parseFontRecord, type FontRecord } from './contracts';
import { prepareFontRetention } from './retention';

async function collectRetiredFonts(signal?: AbortSignal) {
  signal?.throwIfAborted();
  const db = await initDB();
  const rows: unknown[] = await db.getAll(
    FONT_LIBRARY_STORE,
    IDBKeyRange.bound('face-file-', 'face-file-\uffff')
  );
  const candidates = rows.map(parseFontRecord).filter((row): row is FontRecord => !!row?.retired);
  if (!candidates.length || !(await tryAssetResourceCleanup(async () => true))) return;
  const collect = await runWithAssetResourceRead(() => prepareFontRetention(db, signal), {
    notifyOnRelease: false,
  });
  const operation = await runWithPersistenceMutationTransition(() =>
    tryRunWithDurableAssetLifecycleLock(async (lifecycle) => {
      signal?.throwIfAborted();
      if (db !== capturePreparedDatabase()) return;
      // A publication can name a face in its document payload without owning the font asset.
      if (await hasReadyJournalData(lifecycle)) return;
      if ((await readWritingAssetIds(candidates.map((row) => row.assetId))).length) return;
      return tryRunWithAtomicPersistenceMutationPermit((permit) =>
        tryAssetResourceCleanup(() => collect(candidates, permit))
      );
    })
  );
  // Replay takes its own reader and lifecycle gates. A crash here leaves a durable intent.
  if (operation && db === capturePreparedDatabase())
    await completePhysicalDeleteOperation(operation, undefined, {
      isolateRefusals: true,
      ...(signal ? { signal } : {}),
    });
}

/** Coalesce profile maintenance across tabs. A failed proof leaves the face for a later pass. */
export async function cleanupRetiredFonts(signal?: AbortSignal): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks || signal?.aborted) return;
  await locks.request(
    'sniptale:font-cleanup',
    { mode: 'exclusive', ifAvailable: true },
    async (lock) => {
      if (lock) await collectRetiredFonts(signal);
    }
  );
}
