import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { expect, it, vi } from 'vitest';
import { DB_NAME, SCHEMA_CONTRACTS_STORE } from '../infrastructure/indexed-db/core.stores';
import { handleDatabaseUpgrade } from '../infrastructure/indexed-db/upgrade/core';

it('opens the previous profile with empty folders and rejects old writers', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', {
    storage: {
      estimate: async () => ({ quota: 16 * 1024 * 1024, usage: 0 }),
      persist: async () => true,
    },
  });
  try {
    const source = await openDB(DB_NAME, 102, {
      upgrade(db, old, next, tx) {
        handleDatabaseUpgrade(db, old, next, tx);
        for (const name of ['library_folders', 'library_placements', 'library_folder_state'])
          db.deleteObjectStore(name);
        void tx.objectStore(SCHEMA_CONTRACTS_STORE).delete('libraryFolders');
      },
    });
    const font = { key: 'mode:video', enabled: true };
    await source.put('font_library', font);
    source.close();
    vi.resetModules();
    const { initDB } = await import('../infrastructure/indexed-db/core');
    const opened = await initDB();
    try {
      expect(opened.version).toBe(103);
      expect(await opened.get('font_library', font.key)).toEqual(font);
      expect(await opened.count('library_folders')).toBe(0);
      expect(await opened.count('library_placements')).toBe(0);
      expect(await opened.count('library_folder_state')).toBe(0);
      expect(opened.transaction('library_folders').store.index('nameKey').unique).toBe(true);
      expect(await initDB()).toBe(opened);
      await expect(openDB(DB_NAME, 102)).rejects.toMatchObject({ name: 'VersionError' });
    } finally {
      opened.close();
    }
    vi.resetModules();
    const reopened = await (await import('../infrastructure/indexed-db/core')).initDB();
    expect(await reopened.get('font_library', font.key)).toEqual(font);
    reopened.close();
  } finally {
    vi.resetModules();
    vi.unstubAllGlobals();
  }
});
