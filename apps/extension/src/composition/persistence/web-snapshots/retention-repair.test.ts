import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import {
  ROW_REFERENCE_FIELD,
  ROW_REFERENCE_INDEX,
  QUARANTINED_WEB_SNAPSHOT_REFERENCES as quarantineKey,
  UNKNOWN_ASSET_REFERENCES,
  stripRowReferenceMetadata,
} from '../infrastructure/indexed-db/row-index-contract';
import { repairWebSnapshotAssetReferences } from './retention-repair';

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock('../infrastructure/indexed-db/mutation', () => ({ runWithIndexedDbMutation: mutate }));

const storeName = 'web_snapshots';
let sequence = 0;
let raw: IDBPDatabase;
let admitted: IDBPDatabase;
const readIndex = vi.fn();
const readKey = vi.fn();
const beforePut = vi.fn();
const beforeTransaction = vi.fn();

function createRepairPort() {
  return {
    transaction(name: string, mode: 'readwrite') {
      beforeTransaction(name, mode);
      const tx = admitted.transaction(name, mode);
      return {
        done: tx.done,
        abort: () => tx.abort(),
        objectStore() {
          const store = tx.objectStore(name);
          return {
            index(indexName: string) {
              return {
                getKey(key: string) {
                  readKey(indexName, key);
                  return store.index(indexName).getKey(key);
                },
                getAll(key: string, count: number) {
                  readIndex(indexName, key, count);
                  return store.index(indexName).getAll(key, count);
                },
              };
            },
            put(value: unknown) {
              beforePut(value);
              return store.put(value);
            },
          };
        },
      };
    },
  };
}

beforeEach(async () => {
  vi.resetAllMocks();
  raw = await openDB(`web-snapshot-reference-repair-${++sequence}`, 1, {
    upgrade(db) {
      const store = db.createObjectStore(storeName, { keyPath: 'id' });
      store.createIndex(ROW_REFERENCE_INDEX, ROW_REFERENCE_FIELD, { multiEntry: true });
    },
  });
  admitted = withIndexedRowProjections(raw);
  mutate.mockImplementation(async (run: (db: ReturnType<typeof createRepairPort>) => unknown) =>
    run(createRepairPort())
  );
});

afterEach(() => raw.close());

function oldSnapshot(id: string) {
  return {
    id,
    packageAssetId: `${id}-package`,
    screenshotAssetId: `${id}-screenshot`,
    screenshotMimeType: 'broken',
    manifest: { body: { originalCaptureField: ['kept exactly'] } },
    [ROW_REFERENCE_FIELD]: [UNKNOWN_ASSET_REFERENCES],
  };
}

function readUnknownKeys() {
  return raw.getAllKeysFromIndex(storeName, ROW_REFERENCE_INDEX, UNKNOWN_ASSET_REFERENCES);
}

it.each([null, 'nested/screenshot', 'screenshot-\uD800'])(
  'reprojects legacy rows and quarantines an unavailable locator %s',
  async (locator) => {
    const repaired = oldSnapshot('known');
    const opaque = { ...oldSnapshot('opaque'), screenshotAssetId: locator };
    const alreadyIndexed = {
      ...oldSnapshot('ready'),
      [ROW_REFERENCE_FIELD]: ['asset:ready-package'],
    };
    await Promise.all([repaired, opaque, alreadyIndexed].map((row) => raw.put(storeName, row)));

    await expect(repairWebSnapshotAssetReferences(admitted)).resolves.toBe(true);

    expect(readIndex).toHaveBeenCalledExactlyOnceWith(
      ROW_REFERENCE_INDEX,
      UNKNOWN_ASSET_REFERENCES,
      32
    );
    expect(beforePut).toHaveBeenCalledTimes(2);
    expect(beforePut).toHaveBeenCalledWith(stripRowReferenceMetadata(repaired));
    expect(await raw.get(storeName, repaired.id)).toEqual({
      ...repaired,
      [ROW_REFERENCE_FIELD]: ['asset:known-package', 'asset:known-screenshot'],
    });
    expect(await raw.get(storeName, opaque.id)).toEqual({
      ...opaque,
      [ROW_REFERENCE_FIELD]: [UNKNOWN_ASSET_REFERENCES, quarantineKey],
    });
    expect(await raw.get(storeName, alreadyIndexed.id)).toEqual(alreadyIndexed);
    expect(await readUnknownKeys()).toEqual(['opaque']);

    await expect(repairWebSnapshotAssetReferences(admitted)).resolves.toBe(true);
    expect(readIndex).toHaveBeenCalledTimes(1);
    expect(beforeTransaction).toHaveBeenCalledTimes(1);
    expect(beforePut).toHaveBeenCalledTimes(2);
    expect(readKey).toHaveBeenCalledWith(ROW_REFERENCE_INDEX, quarantineKey);

    await admitted.put(storeName, { ...opaque, screenshotAssetId: 'restored-screenshot' });
    await expect(repairWebSnapshotAssetReferences(admitted)).resolves.toBe(false);
    expect(await readUnknownKeys()).toEqual([]);
    expect(
      await raw.getKeyFromIndex(storeName, ROW_REFERENCE_INDEX, quarantineKey)
    ).toBeUndefined();
    expect(beforeTransaction).toHaveBeenCalledTimes(1);
  }
);

it('commits bounded batches and resumes from the remaining markers after cancellation', async () => {
  const entries = Array.from({ length: 35 }, (_, index) =>
    oldSnapshot(`legacy-${String(index).padStart(2, '0')}`)
  );
  await Promise.all(entries.map((row) => raw.put(storeName, row)));
  const controller = new AbortController();
  mutate.mockImplementationOnce(
    async (run: (db: ReturnType<typeof createRepairPort>) => unknown) => {
      const result = await run(createRepairPort());
      controller.abort();
      return result;
    }
  );

  await repairWebSnapshotAssetReferences(admitted, controller.signal);
  expect(beforeTransaction).toHaveBeenCalledTimes(1);
  expect(beforePut).toHaveBeenCalledTimes(32);
  expect(await readUnknownKeys()).toEqual(entries.slice(32).map(({ id }) => id));

  await repairWebSnapshotAssetReferences(admitted);
  expect(beforeTransaction).toHaveBeenCalledTimes(2);
  expect(beforePut).toHaveBeenCalledTimes(35);
  expect(await readUnknownKeys()).toEqual([]);
});

it('preserves a replacement and a deletion committed before repair admission', async () => {
  await raw.put(storeName, oldSnapshot('retired'));
  await raw.put(storeName, oldSnapshot('recreated'));
  const waiting = Promise.withResolvers<void>();
  const admit = Promise.withResolvers<void>();
  mutate.mockImplementationOnce(
    async (run: (db: ReturnType<typeof createRepairPort>) => unknown) => {
      waiting.resolve();
      await admit.promise;
      return run(createRepairPort());
    }
  );
  const repair = repairWebSnapshotAssetReferences(admitted);
  await waiting.promise;
  const replacement = { ...oldSnapshot('recreated'), packageAssetId: 'new-package' };
  try {
    const writer = admitted.transaction(storeName, 'readwrite');
    await writer.objectStore(storeName).delete('retired');
    await writer.objectStore(storeName).delete('recreated');
    await writer.objectStore(storeName).put(replacement);
    await writer.done;
  } finally {
    admit.resolve();
    await repair;
  }
  expect(beforePut).not.toHaveBeenCalled();
  expect(await raw.get(storeName, 'retired')).toBeUndefined();
  expect(await raw.get(storeName, 'recreated')).toEqual({
    ...replacement,
    [ROW_REFERENCE_FIELD]: ['asset:new-package', 'asset:recreated-screenshot'],
  });
});

it('rolls back an earlier rewrite when a later write fails and can safely retry', async () => {
  await raw.put(storeName, oldSnapshot('first'));
  await raw.put(storeName, oldSnapshot('last'));
  const error = new Error('Repair write failed');
  beforePut
    .mockImplementationOnce(() => undefined)
    .mockImplementationOnce(() => {
      throw error;
    });

  await expect(repairWebSnapshotAssetReferences(admitted)).rejects.toBe(error);
  expect(await readUnknownKeys()).toEqual(['first', 'last']);

  await repairWebSnapshotAssetReferences(admitted);
  expect(await readUnknownKeys()).toEqual([]);
});

it('lets a later native writer recreate the same identity with only its new bindings', async () => {
  const existing = oldSnapshot('replaced');
  await raw.put(storeName, existing);
  const replacement = { ...existing, packageAssetId: 'new-source' };
  let queuedWrite = Promise.resolve();
  beforePut.mockImplementationOnce(() => {
    queuedWrite = (async () => {
      const writer = admitted.transaction(storeName, 'readwrite');
      const store = writer.objectStore(storeName);
      await store.delete(existing.id);
      await store.put(replacement);
      await writer.done;
    })();
  });

  await repairWebSnapshotAssetReferences(admitted);
  await queuedWrite;

  expect(beforePut).toHaveBeenCalledOnce();
  expect(await raw.get(storeName, existing.id)).toEqual({
    ...replacement,
    [ROW_REFERENCE_FIELD]: ['asset:new-source', 'asset:replaced-screenshot'],
  });
  expect(await readUnknownKeys()).toEqual([]);
});
