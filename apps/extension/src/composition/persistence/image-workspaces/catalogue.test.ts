import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import { IMAGE_WORKSPACES_STORE, TRASHED_AT_INDEX } from '../infrastructure/indexed-db/core.stores';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import {
  ROW_REFERENCE_FIELD,
  ROW_REFERENCE_INDEX,
} from '../infrastructure/indexed-db/row-index-contract';
import type { LibraryLifecycle } from '../library-lifecycle/contracts';

const state = vi.hoisted(() => ({
  initDB: vi.fn<() => Promise<IDBPDatabase>>(),
}));

vi.mock('../infrastructure/indexed-db/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: () => state.initDB(),
}));

import { listImageWorkspaceProjectSummaries, readStoredImageWorkspaces } from './read';

interface OperationLog {
  getAll: number;
  getAllFromIndex: {
    store: string;
    index: string;
    query: unknown;
    resultCount: number;
  }[];
  transaction: number;
}

let activeDbName = '';
let rawDb: IDBPDatabase | null = null;
let projectedDb: IDBPDatabase | null = null;
let operations: OperationLog;

function createObservedDb(db: IDBPDatabase): IDBPDatabase {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'getAll') {
        return (...args: unknown[]) => {
          operations.getAll += 1;
          return Reflect.apply(target.getAll, target, args);
        };
      }
      if (prop === 'getAllFromIndex') {
        return async (...args: unknown[]) => {
          const [store, index, query] = args;
          const rows = (await Reflect.apply(target.getAllFromIndex, target, args)) as unknown[];
          operations.getAllFromIndex.push({
            store: String(store),
            index: String(index),
            query,
            resultCount: rows.length,
          });
          return rows;
        };
      }
      if (prop === 'transaction') {
        return (...args: unknown[]) => {
          operations.transaction += 1;
          return Reflect.apply(target.transaction, target, args);
        };
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function createWorkspaceRow(args: {
  aggregateId: string;
  sourceMediaId?: string;
  lifecycle?: LibraryLifecycle;
  displayName?: string;
  canvasWidth?: number;
  canvasHeight?: number;
  createdAt?: number;
  updatedAt?: number;
  revision?: number;
}) {
  const baseDocument = createEditorDocumentFixture();
  const persisted = createPersistedEditorDocumentFixture(
    {
      ...baseDocument,
      canvasWidth: args.canvasWidth ?? baseDocument.canvasWidth,
      canvasHeight: args.canvasHeight ?? baseDocument.canvasHeight,
    },
    `${args.aggregateId}-source`
  );
  return {
    aggregateId: args.aggregateId,
    ...(args.sourceMediaId === undefined ? {} : { sourceMediaId: args.sourceMediaId }),
    ...(args.lifecycle === undefined ? {} : { lifecycle: args.lifecycle }),
    createdAt: args.createdAt ?? 10,
    document: {
      ...persisted,
      ...(args.displayName === undefined ? {} : { displayName: args.displayName }),
    },
    revision: args.revision ?? 1,
    sourceTitle: null,
    sourceUrl: null,
    updatedAt: args.updatedAt ?? 20,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  operations = { getAll: 0, getAllFromIndex: [], transaction: 0 };
  activeDbName = `image-workspace-catalogue-test-${crypto.randomUUID()}`;
  rawDb = await openDB(activeDbName, 1, {
    upgrade(db) {
      const store = db.createObjectStore(IMAGE_WORKSPACES_STORE, { keyPath: 'aggregateId' });
      store.createIndex('updatedAt', 'updatedAt');
      store.createIndex(ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true });
      store.createIndex(TRASHED_AT_INDEX, 'lifecycle.trashedAt');
    },
  });
  projectedDb = withIndexedRowProjections(rawDb);
  const observed = createObservedDb(projectedDb);
  state.initDB.mockImplementation(async () => observed);
});

afterEach(async () => {
  rawDb?.close();
  rawDb = null;
  projectedDb = null;
  if (activeDbName) await deleteDB(activeDbName);
});

it('reads only independent Image projects via the media: prefix range without full getAll', async () => {
  const db = projectedDb!;
  const libraryLifecycle = (updatedAt: number, trashedAt?: number): LibraryLifecycle => ({
    storageClass: 'library',
    savedAt: updatedAt,
    updatedAt,
    ...(trashedAt === undefined ? {} : { trashedAt }),
  });

  // Legacy workspaces bound to originals (must be excluded by the index range itself).
  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({ aggregateId: 'legacy-1', updatedAt: 999 })
  );
  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({ aggregateId: 'legacy-2', updatedAt: 998 })
  );

  // Independent projects: active, trashed, missing original, Unicode IDs, equal updatedAt tie-break.
  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({
      aggregateId: 'project-a',
      sourceMediaId: 'z-missing-original',
      lifecycle: libraryLifecycle(100),
      displayName: '  Trimmed Title  ',
      canvasWidth: 1440,
      canvasHeight: 900,
      createdAt: 50,
      updatedAt: 200,
      revision: 4,
    })
  );
  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({
      aggregateId: 'project-b',
      sourceMediaId: 'a-existing-original',
      lifecycle: libraryLifecycle(120, 150),
      displayName: '   ',
      canvasWidth: 800,
      canvasHeight: 600,
      createdAt: 60,
      updatedAt: 200,
      revision: 2,
    })
  );
  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({
      aggregateId: 'проект-🎨-1',
      sourceMediaId: 'оригинал:🖼️;测试-\uFFFF',
      lifecycle: libraryLifecycle(300),
      displayName: 'Unicode Work',
      canvasWidth: 1920,
      canvasHeight: 1080,
      createdAt: 70,
      updatedAt: 300,
      revision: 7,
    })
  );

  // Invalid rows: corrupt document with valid sourceMediaId, self-referencing sourceMediaId, temporary lifecycle.
  await db.put(IMAGE_WORKSPACES_STORE, {
    aggregateId: 'invalid-doc',
    sourceMediaId: 'valid-source',
    lifecycle: libraryLifecycle(400),
    createdAt: 1,
    updatedAt: 400,
    revision: 1,
    sourceTitle: null,
    sourceUrl: null,
    document: { broken: true },
  });
  await db.put(IMAGE_WORKSPACES_STORE, {
    ...createWorkspaceRow({
      aggregateId: 'self-ref',
      sourceMediaId: 'self-ref',
      lifecycle: libraryLifecycle(401),
      updatedAt: 401,
    }),
  });
  await db.put(IMAGE_WORKSPACES_STORE, {
    ...createWorkspaceRow({
      aggregateId: 'temp-lifecycle',
      sourceMediaId: 'temp-source',
      lifecycle: { storageClass: 'temporary', savedAt: null, updatedAt: 402 },
      updatedAt: 402,
    }),
  });

  operations.getAll = 0;
  operations.getAllFromIndex = [];
  operations.transaction = 0;

  const summaries = await listImageWorkspaceProjectSummaries();

  expect(operations.getAll).toBe(0);
  expect(operations.transaction).toBe(0);
  expect(operations.getAllFromIndex).toHaveLength(1);
  const [call] = operations.getAllFromIndex;
  expect(call?.store).toBe(IMAGE_WORKSPACES_STORE);
  expect(call?.index).toBe(ROW_REFERENCE_INDEX);
  expect(call?.query).toBeInstanceOf(IDBKeyRange);
  const range = call?.query as IDBKeyRange;
  expect(range.lower).toBe('media:');
  expect(range.lowerOpen).toBe(false);
  expect(range.upper).toBe('media;');
  expect(range.upperOpen).toBe(true);
  // 3 valid independent + 2 invalid with valid media: key ('invalid-doc', 'temp-lifecycle');
  // excludes 'legacy-1', 'legacy-2', and 'self-ref' (indexed as unknown:media).
  expect(call?.resultCount).toBe(5);

  expect(summaries).toEqual([
    {
      aggregateId: 'проект-🎨-1',
      sourceMediaId: 'оригинал:🖼️;测试-\uFFFF',
      name: 'Unicode Work',
      lifecycle: libraryLifecycle(300),
      createdAt: 70,
      updatedAt: 300,
      revision: 7,
      width: 1920,
      height: 1080,
    },
    {
      aggregateId: 'project-a',
      sourceMediaId: 'z-missing-original',
      name: 'Trimmed Title',
      lifecycle: libraryLifecycle(100),
      createdAt: 50,
      updatedAt: 200,
      revision: 4,
      width: 1440,
      height: 900,
    },
    {
      aggregateId: 'project-b',
      sourceMediaId: 'a-existing-original',
      name: null,
      lifecycle: libraryLifecycle(120, 150),
      createdAt: 60,
      updatedAt: 200,
      revision: 2,
      width: 800,
      height: 600,
    },
  ]);

  // Parity check against the full-inventory reader.
  const fullInventorySummaries = (await readStoredImageWorkspaces()).flatMap((workspace) => {
    const { aggregateId, sourceMediaId, lifecycle, createdAt, updatedAt, revision, document } =
      workspace;
    if (sourceMediaId === undefined || lifecycle === undefined) return [];
    return [
      {
        aggregateId,
        sourceMediaId,
        name: document.displayName?.trim() || null,
        lifecycle,
        createdAt,
        updatedAt,
        revision,
        width: document.canvasWidth,
        height: document.canvasHeight,
      },
    ];
  });
  expect(summaries).toEqual(fullInventorySummaries);
});

it('stays current across canonical write, update, delete, and recreate cycles', async () => {
  const db = projectedDb!;
  const lifecycle = (updatedAt: number): LibraryLifecycle => ({
    storageClass: 'library',
    savedAt: updatedAt,
    updatedAt,
  });

  await expect(listImageWorkspaceProjectSummaries()).resolves.toEqual([]);

  const initial = createWorkspaceRow({
    aggregateId: 'project-cycle',
    sourceMediaId: 'orig-1',
    lifecycle: lifecycle(10),
    displayName: 'Draft v1',
    updatedAt: 10,
    revision: 1,
  });
  await db.put(IMAGE_WORKSPACES_STORE, initial);
  await expect(listImageWorkspaceProjectSummaries()).resolves.toEqual([
    expect.objectContaining({
      aggregateId: 'project-cycle',
      sourceMediaId: 'orig-1',
      name: 'Draft v1',
      revision: 1,
      updatedAt: 10,
    }),
  ]);

  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({
      aggregateId: 'project-cycle',
      sourceMediaId: 'orig-1',
      lifecycle: lifecycle(25),
      displayName: 'Edited v2',
      updatedAt: 25,
      revision: 2,
    })
  );
  await expect(listImageWorkspaceProjectSummaries()).resolves.toEqual([
    expect.objectContaining({
      aggregateId: 'project-cycle',
      name: 'Edited v2',
      revision: 2,
      updatedAt: 25,
    }),
  ]);

  await db.delete(IMAGE_WORKSPACES_STORE, 'project-cycle');
  await expect(listImageWorkspaceProjectSummaries()).resolves.toEqual([]);

  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({
      aggregateId: 'project-cycle',
      sourceMediaId: 'orig-2',
      lifecycle: lifecycle(40),
      displayName: 'Recreated',
      updatedAt: 40,
      revision: 1,
    })
  );
  await expect(listImageWorkspaceProjectSummaries()).resolves.toEqual([
    expect.objectContaining({
      aggregateId: 'project-cycle',
      sourceMediaId: 'orig-2',
      name: 'Recreated',
      revision: 1,
      updatedAt: 40,
    }),
  ]);
  expect(operations.getAll).toBe(0);
});

it('does not start an IDB request when cancelled during initDB admission', async () => {
  const controller = new AbortController();
  const admission = Promise.withResolvers<IDBPDatabase>();
  state.initDB.mockReturnValueOnce(admission.promise);

  const read = listImageWorkspaceProjectSummaries({ signal: controller.signal });
  expect(state.initDB).toHaveBeenCalledOnce();
  controller.abort();
  admission.resolve(createObservedDb(projectedDb!));

  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  expect(operations.getAll).toBe(0);
  expect(operations.getAllFromIndex).toHaveLength(0);
});

it('does not publish a cancelled result when aborted while the index read is in flight', async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const pendingRows = Promise.withResolvers<unknown[]>();
  const row = createWorkspaceRow({
    aggregateId: 'project-inflight',
    sourceMediaId: 'orig-1',
    lifecycle: { storageClass: 'library', savedAt: 10, updatedAt: 10 },
    displayName: 'Should not publish',
    updatedAt: 10,
  });
  const base = createObservedDb(projectedDb!);
  const delayedDb = new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'getAllFromIndex') {
        return () => {
          started.resolve();
          return pendingRows.promise;
        };
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  state.initDB.mockResolvedValueOnce(delayedDb);

  const read = listImageWorkspaceProjectSummaries({ signal: controller.signal });
  await started.promise;
  controller.abort();
  pendingRows.resolve([row]);

  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
});
