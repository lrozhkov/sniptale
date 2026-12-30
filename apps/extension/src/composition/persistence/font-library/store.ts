import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import type { FontEditor } from '../../../features/fonts/types';
import { capturePreparedDatabase, initDB } from '../infrastructure/indexed-db/core';
import { FONT_LIBRARY_STORE } from '../infrastructure/indexed-db/core.stores';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import {
  runWithDurableAssetLifecycleLock,
  runWithPersistenceMutationTransition,
} from '../infrastructure/mutation-barrier';
import { parseFontRecord, fontPreference } from './contracts';

export { beginFontPublication, readFontAsset } from './publication';

export async function storedFonts() {
  const db = await initDB();
  const rows: unknown[] = await db.getAll(FONT_LIBRARY_STORE);
  return rows.map(parseFontRecord).filter((row) => !!row && !row.retired);
}

export async function storedFont(id: LibraryFont) {
  return parseFontRecord(await (await initDB()).get(FONT_LIBRARY_STORE, id));
}

// Hiding a face never invalidates a saved project, an open history stack or an export.
export async function updateFont(
  key: LibraryFont,
  incarnation: string,
  change: { license: string } | { retired: true }
) {
  await initDB();
  await runWithPersistenceMutationTransition(() =>
    runWithDurableAssetLifecycleLock(() =>
      runWithIndexedDbMutation(async (db) => {
        const tx = db.transaction(FONT_LIBRARY_STORE, 'readwrite');
        try {
          const store = tx.objectStore(FONT_LIBRARY_STORE);
          const row = parseFontRecord(await store.get(key));
          if (!row || row.retired || row.incarnation !== incarnation)
            throw new Error('Changed font record.');
          const next = { ...row, ...change, incarnation: crypto.randomUUID() };
          if (!parseFontRecord(next)) throw new Error('Invalid font change.');
          await store.put(next);
          await tx.done;
        } catch (error) {
          return abortIndexedDbMutation(tx, error);
        }
      })
    )
  );
}

type PreferenceKey = `mode:${FontEditor}` | `star:${LibraryFont}`;

export async function readFontMode(editor: FontEditor) {
  return (
    fontPreference(await (await initDB()).get(FONT_LIBRARY_STORE, 'mode:' + editor))?.enabled ??
    false
  );
}

export async function fontFavorites() {
  const db = await initDB();
  const rows: unknown[] = await db.getAll(
    FONT_LIBRARY_STORE,
    IDBKeyRange.bound('star:', 'star:\uffff')
  );
  return rows.map(fontPreference).flatMap((row) => (row?.enabled ? [row.key.slice(5)] : []));
}

/** Capture the profile before reading a system file or queuing a mode change. */
export function beginFontPreference() {
  const original = capturePreparedDatabase();
  return async (key: PreferenceKey, enabled: boolean) => {
    const row = fontPreference({ key, enabled });
    if (!row) throw new Error('Invalid font preference.');
    if (!original || original !== capturePreparedDatabase()) throw new Error('Profile changed.');
    await runWithIndexedDbMutation(async (db) => {
      if (db !== original || db !== capturePreparedDatabase()) throw new Error('Profile changed.');
      if (!enabled) return db.delete(FONT_LIBRARY_STORE, key);
      const tx = db.transaction(FONT_LIBRARY_STORE, 'readwrite');
      try {
        if (key.startsWith('star:face-file-')) {
          const font = parseFontRecord(await tx.store.get(key.slice(5)));
          if (!font || font.retired) throw new Error('Font is unavailable.');
        }
        await tx.store.put(row);
        await tx.done;
      } catch (error) {
        return abortIndexedDbMutation(tx, error);
      }
    });
  };
}
