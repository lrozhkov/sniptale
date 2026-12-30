import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { IDBFactory } from 'fake-indexeddb';
import type { IDBPDatabase } from 'idb';
import { afterEach, beforeEach, vi } from 'vitest';
import * as core from '../infrastructure/indexed-db/core';
import { syncCatalogSnapshotDigest } from '../sync-catalog/catalog-cache';
import { applyFolderCommand, readLibraryFolders } from './commands';
import * as events from '../../../features/media-hub/events';
import type { FolderTree } from '../../../features/media-hub/folders/model';

export const scope = { spaceId: 'space', profileCreatedAt: 1, connectionGeneration: 1 };
const authorization = { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 };
const catalog = { version: 1, key: 'active', ...scope, manifests: [] };
export const target = { scope, authorization, digest: syncCatalogSnapshotDigest(catalog, scope)! };

export function setupFolderDatabase() {
  let db: IDBPDatabase;
  const changes = vi.fn();
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => ({ quota: 16 * 1024 * 1024, usage: 0 }),
        persist: async () => true,
      },
      locks: {
        request: async (_name: string, _options: unknown, run: (lock: object) => unknown) =>
          run({}),
      },
    });
    db = await core.initDB();
    changes.mockReset();
    vi.spyOn(events, 'publishMediaHubLibraryChanged').mockImplementation(changes);
  });
  afterEach(async () => {
    try {
      if (indexedDB instanceof IDBFactory) await core.eraseSniptaleDatabaseForPrivacyErasure();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
  return {
    get db() {
      return db;
    },
    changes,
    async attach() {
      await db.put('sync_connection', {
        version: 1,
        kind: 'sync-connection',
        key: 'connection',
        binding: {
          provider: 'webdav',
          rootUrl: 'https://dav.test/root/',
          accountId: 'user',
          ...scope,
        },
        identity: authorization,
        phase: 'active',
        updateNonce: null,
        credentialId: '10000000-0000-4000-8000-000000000002',
      });
      await db.put('sync_capture', {
        version: 1,
        kind: 'profile',
        key: 'profile',
        enabled: true,
        createdAt: 1,
        spaceId: scope.spaceId,
        connectionGeneration: scope.connectionGeneration,
        checkpointIntervalMs: 0,
      });
      await db.put('sync_catalog_cache', catalog);
    },
  };
}

export async function folder(
  id: string,
  parentId: string | null = null,
  tree: FolderTree = 'files',
  name = id
) {
  return applyFolderCommand({
    type: 'create',
    id,
    parentId,
    tree,
    name,
    expectedRevision: (await readLibraryFolders()).revision,
    commandId: crypto.randomUUID(),
  });
}
