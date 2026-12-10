import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import {
  IMAGE_WORKSPACES_STORE,
  IMAGE_WORKSPACE_SUMMARIES_STORE,
  TRASHED_AT_INDEX,
} from '../infrastructure/indexed-db/core.stores';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import {
  ROW_REFERENCE_FIELD,
  ROW_REFERENCE_INDEX,
} from '../infrastructure/indexed-db/row-index-contract';
import type { LibraryLifecycle } from '../library-lifecycle/contracts';
import { putImageWorkspaceBackupRestore } from './backup-restore';

const state = vi.hoisted(() => ({
  initDB: vi.fn<() => Promise<IDBPDatabase>>(),
  parseCalls: 0,
}));

vi.mock('../infrastructure/indexed-db/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: () => state.initDB(),
}));
vi.mock('./parser', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./parser')>();
  return {
    ...actual,
    parseImageWorkspaceEntry: (value: unknown) => {
      state.parseCalls += 1;
      return actual.parseImageWorkspaceEntry(value);
    },
  };
});

import { listImageWorkspaceProjectSummaries, readStoredImageWorkspaces } from './read';

interface OperationLog {
  getAll: {
    store: string;
    resultCount: number;
  }[];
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
        return async (...args: unknown[]) => {
          const [store] = args;
          const rows = (await Reflect.apply(target.getAll, target, args)) as unknown[];
          operations.getAll.push({
            store: String(store),
            resultCount: rows.length,
          });
          return rows;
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
  state.parseCalls = 0;
  operations = { getAll: [], getAllFromIndex: [], transaction: 0 };
  activeDbName = `image-workspace-catalogue-test-${crypto.randomUUID()}`;
  rawDb = await openDB(activeDbName, 1, {
    upgrade(db) {
      const store = db.createObjectStore(IMAGE_WORKSPACES_STORE, { keyPath: 'aggregateId' });
      store.createIndex('updatedAt', 'updatedAt');
      store.createIndex(ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true });
      store.createIndex(TRASHED_AT_INDEX, 'lifecycle.trashedAt');
      db.createObjectStore(IMAGE_WORKSPACE_SUMMARIES_STORE, { keyPath: 'aggregateId' });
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

it('reads only compact Image project summaries in one bulk request without reading canonical documents', async () => {
  const db = projectedDb!;
  const libraryLifecycle = (updatedAt: number, trashedAt?: number): LibraryLifecycle => ({
    storageClass: 'library',
    savedAt: updatedAt,
    updatedAt,
    ...(trashedAt === undefined ? {} : { trashedAt }),
  });
  const unusualLongName = `Long 🎨 ${'Проект-'.repeat(40)}final`;

  // Legacy workspaces bound to originals (must never enter image_workspace_summaries).
  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({ aggregateId: 'legacy-1', updatedAt: 999 })
  );
  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({ aggregateId: 'legacy-2', updatedAt: 998 })
  );

  // Independent projects: active, trashed, missing original, Unicode IDs, unusual long name, equal updatedAt tie-break.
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
      displayName: `  ${unusualLongName}  `,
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

  operations.getAll = [];
  operations.getAllFromIndex = [];
  operations.transaction = 0;
  state.parseCalls = 0;

  const summaries = await listImageWorkspaceProjectSummaries();

  expect(operations.transaction).toBe(0);
  expect(operations.getAllFromIndex).toHaveLength(0);
  expect(operations.getAll).toEqual([{ store: IMAGE_WORKSPACE_SUMMARIES_STORE, resultCount: 3 }]);
  expect(state.parseCalls).toBe(0);

  expect(summaries).toEqual([
    {
      aggregateId: 'проект-🎨-1',
      sourceMediaId: 'оригинал:🖼️;测试-\uFFFF',
      name: unusualLongName,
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
  expect(operations.getAll.every((call) => call.store === IMAGE_WORKSPACE_SUMMARIES_STORE)).toBe(
    true
  );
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
  expect(operations.getAll).toHaveLength(0);
  expect(operations.getAllFromIndex).toHaveLength(0);
});

it('does not publish a cancelled result when aborted while the summary read is in flight', async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const pendingRows = Promise.withResolvers<unknown[]>();
  const summary = {
    aggregateId: 'project-inflight',
    sourceMediaId: 'orig-1',
    name: 'Should not publish',
    lifecycle: { storageClass: 'library', savedAt: 10, updatedAt: 10 },
    createdAt: 10,
    updatedAt: 10,
    revision: 1,
    width: 100,
    height: 100,
  };
  const base = createObservedDb(projectedDb!);
  const delayedDb = new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === 'getAll') {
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
  pendingRows.resolve([summary]);

  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
});

it('parses writes once and evicts stale cards on overwrite, range delete and clear', async () => {
  const db = projectedDb!;
  const lifecycle = (updatedAt: number): LibraryLifecycle => ({
    storageClass: 'library',
    savedAt: updatedAt,
    updatedAt,
  });

  const projectA = createWorkspaceRow({
    aggregateId: 'a-project',
    sourceMediaId: 'orig-a',
    lifecycle: lifecycle(10),
    displayName: 'Alpha',
    updatedAt: 10,
    revision: 1,
  });
  state.parseCalls = 0;
  await db.put(IMAGE_WORKSPACES_STORE, projectA);
  expect(state.parseCalls).toBe(1);
  // Canonical row remains portable with no private summary or retention fields.
  expect(await db.get(IMAGE_WORKSPACES_STORE, 'a-project')).toEqual(projectA);

  const projectB = createWorkspaceRow({
    aggregateId: 'b-project',
    sourceMediaId: 'orig-b',
    lifecycle: lifecycle(20),
    displayName: 'Beta',
    updatedAt: 20,
    revision: 1,
  });
  state.parseCalls = 0;
  await db.add(IMAGE_WORKSPACES_STORE, projectB);
  expect(state.parseCalls).toBe(1);

  const projectC = createWorkspaceRow({
    aggregateId: 'c-project',
    sourceMediaId: 'orig-c',
    lifecycle: lifecycle(30),
    displayName: 'Gamma',
    updatedAt: 30,
    revision: 1,
  });
  await db.put(IMAGE_WORKSPACES_STORE, projectC);

  // Malformed overwrite must evict the prior summary atomically.
  await db.put(IMAGE_WORKSPACES_STORE, {
    ...projectA,
    document: { broken: true },
  });
  expect((await listImageWorkspaceProjectSummaries()).map((item) => item.aggregateId)).toEqual([
    'c-project',
    'b-project',
  ]);

  // Legacy standalone overwrite must also evict the prior summary atomically.
  await db.put(
    IMAGE_WORKSPACES_STORE,
    createWorkspaceRow({ aggregateId: 'b-project', updatedAt: 25 })
  );
  expect((await listImageWorkspaceProjectSummaries()).map((item) => item.aggregateId)).toEqual([
    'c-project',
  ]);

  // Restore a-project and b-project, then delete via IDBKeyRange.
  await db.put(IMAGE_WORKSPACES_STORE, projectA);
  await db.put(IMAGE_WORKSPACES_STORE, projectB);
  await db.delete(IMAGE_WORKSPACES_STORE, IDBKeyRange.bound('a-project', 'b-project'));
  expect((await listImageWorkspaceProjectSummaries()).map((item) => item.aggregateId)).toEqual([
    'c-project',
  ]);
  expect(await db.get(IMAGE_WORKSPACES_STORE, 'a-project')).toBeUndefined();
  expect(await db.get(IMAGE_WORKSPACES_STORE, 'b-project')).toBeUndefined();

  // Clear removes both canonical and summary rows atomically.
  await db.clear(IMAGE_WORKSPACES_STORE);
  expect(await listImageWorkspaceProjectSummaries()).toEqual([]);
  expect(await db.getAll(IMAGE_WORKSPACES_STORE)).toEqual([]);
});

it('rolls back both stores on a late card write failure and accepts retry', async () => {
  const db = projectedDb!;
  const lifecycle = (updatedAt: number): LibraryLifecycle => ({
    storageClass: 'library',
    savedAt: updatedAt,
    updatedAt,
  });

  const initial = createWorkspaceRow({
    aggregateId: 'rollback-project',
    sourceMediaId: 'orig-1',
    lifecycle: lifecycle(10),
    displayName: 'Initial v1',
    updatedAt: 10,
    revision: 1,
  });
  await db.put(IMAGE_WORKSPACES_STORE, initial);

  const updated = createWorkspaceRow({
    aggregateId: 'rollback-project',
    sourceMediaId: 'orig-1',
    lifecycle: lifecycle(20),
    displayName: 'Updated v2',
    updatedAt: 20,
    revision: 2,
  });

  const nativePut = IDBObjectStore.prototype.put;
  let rootPutSucceeded = false;
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey
  ) {
    if (this.name === IMAGE_WORKSPACES_STORE) {
      const request = nativePut.call(this, value, key);
      request.addEventListener(
        'success',
        () => {
          rootPutSucceeded = true;
        },
        { once: true }
      );
      return request;
    }
    if (this.name === IMAGE_WORKSPACE_SUMMARIES_STORE) {
      throw new DOMException('Simulated summary quota failure', 'QuotaExceededError');
    }
    return nativePut.call(this, value, key);
  });

  try {
    await expect(db.put(IMAGE_WORKSPACES_STORE, updated)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    expect(rootPutSucceeded).toBe(true);
  } finally {
    fault.mockRestore();
  }

  // Both canonical root and compact summary rolled back to v1.
  expect(await db.get(IMAGE_WORKSPACES_STORE, 'rollback-project')).toEqual(initial);
  expect(await listImageWorkspaceProjectSummaries()).toEqual([
    expect.objectContaining({
      aggregateId: 'rollback-project',
      name: 'Initial v1',
      revision: 1,
      updatedAt: 10,
    }),
  ]);

  // Retry succeeds cleanly and updates both stores atomically.
  await db.put(IMAGE_WORKSPACES_STORE, updated);
  expect(await db.get(IMAGE_WORKSPACES_STORE, 'rollback-project')).toEqual(updated);
  expect(await listImageWorkspaceProjectSummaries()).toEqual([
    expect.objectContaining({
      aggregateId: 'rollback-project',
      name: 'Updated v2',
      revision: 2,
      updatedAt: 20,
    }),
  ]);
});

it('keeps project and card revisions aligned across two parallel connections', async () => {
  const secondRaw = await openDB(activeDbName, 1);
  const connA = projectedDb!;
  const connB = withIndexedRowProjections(secondRaw);
  const lifecycle = (updatedAt: number): LibraryLifecycle => ({
    storageClass: 'library',
    savedAt: updatedAt,
    updatedAt,
  });

  try {
    const firstWrite = createWorkspaceRow({
      aggregateId: 'shared-id',
      sourceMediaId: 'orig-1',
      lifecycle: lifecycle(100),
      displayName: 'Writer A',
      updatedAt: 100,
      revision: 2,
    });
    const secondWrite = createWorkspaceRow({
      aggregateId: 'shared-id',
      sourceMediaId: 'orig-1',
      lifecycle: lifecycle(200),
      displayName: 'Writer B',
      updatedAt: 200,
      revision: 3,
    });
    const distinctA = createWorkspaceRow({
      aggregateId: 'distinct-a',
      sourceMediaId: 'orig-a',
      lifecycle: lifecycle(150),
      displayName: 'Distinct A',
      updatedAt: 150,
      revision: 1,
    });
    const distinctB = createWorkspaceRow({
      aggregateId: 'distinct-b',
      sourceMediaId: 'orig-b',
      lifecycle: lifecycle(160),
      displayName: 'Distinct B',
      updatedAt: 160,
      revision: 1,
    });

    const txA = connA.transaction(IMAGE_WORKSPACES_STORE, 'readwrite');
    const txB = connB.transaction(IMAGE_WORKSPACES_STORE, 'readwrite');
    await Promise.all([
      txA.store.put(firstWrite),
      txA.store.put(distinctA),
      txA.done,
      txB.store.put(secondWrite),
      txB.store.put(distinctB),
      txB.done,
    ]);

    // A single readonly snapshot sees matching canonical and projected revisions for every ID.
    const snapshotTx = connA.transaction(
      [IMAGE_WORKSPACES_STORE, IMAGE_WORKSPACE_SUMMARIES_STORE],
      'readonly'
    );
    const [canonicalRows, summaryRows] = await Promise.all([
      snapshotTx.objectStore(IMAGE_WORKSPACES_STORE).getAll(),
      snapshotTx.objectStore(IMAGE_WORKSPACE_SUMMARIES_STORE).getAll(),
    ]);
    await snapshotTx.done;

    const canonicalById = new Map(
      (canonicalRows as ReturnType<typeof createWorkspaceRow>[]).map((row) => [
        row.aggregateId,
        row,
      ])
    );
    expect(summaryRows).toHaveLength(3);
    for (const summary of summaryRows as {
      aggregateId: string;
      revision: number;
      updatedAt: number;
      name: string | null;
      sourceMediaId: string;
    }[]) {
      const canonical = canonicalById.get(summary.aggregateId);
      expect(canonical).toBeDefined();
      expect(summary.revision).toBe(canonical?.revision);
      expect(summary.updatedAt).toBe(canonical?.updatedAt);
      expect(summary.sourceMediaId).toBe(canonical?.sourceMediaId);
      expect(summary.name).toBe(canonical?.document.displayName?.trim() || null);
    }
  } finally {
    secondRaw.close();
  }
});

it('restores cards atomically from backup without changing portable fields', async () => {
  const db = projectedDb!;
  const restored = createWorkspaceRow({
    aggregateId: 'restored-project',
    sourceMediaId: 'orig-restored',
    lifecycle: { storageClass: 'library', savedAt: 50, updatedAt: 50 },
    displayName: 'Restored Project',
    canvasWidth: 1024,
    canvasHeight: 768,
    createdAt: 40,
    updatedAt: 50,
    revision: 3,
  });
  const refsByAssetId = new Map(
    restored.document.assets.map((asset) => [
      asset.assetId,
      {
        assetId: asset.assetId,
        createdAt: 40,
        location: { kind: 'opfs' as const, objectKey: `objects/${asset.assetId}` },
        mimeType: 'image/png',
        sha256: null,
        size: 16,
      },
    ])
  );
  const tx = db.transaction(IMAGE_WORKSPACES_STORE, 'readwrite');
  await putImageWorkspaceBackupRestore({
    entry: restored,
    ownerStore: { put: async () => undefined },
    refStore: { put: async () => undefined },
    refsByAssetId,
    workspaceStore: tx.store as unknown as { put(value: typeof restored): Promise<unknown> },
  });
  await tx.done;

  expect(await db.get(IMAGE_WORKSPACES_STORE, 'restored-project')).toEqual(restored);
  expect(await listImageWorkspaceProjectSummaries()).toEqual([
    {
      aggregateId: 'restored-project',
      sourceMediaId: 'orig-restored',
      name: 'Restored Project',
      lifecycle: { storageClass: 'library', savedAt: 50, updatedAt: 50 },
      createdAt: 40,
      updatedAt: 50,
      revision: 3,
      width: 1024,
      height: 768,
    },
  ]);
});
