import '../fake-indexed-db.test-support';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withIndexedRowProjections } from '../indexed-row-projections';
import { runProvenanceUrlMaintenance } from './provenance';

const name = 'provenance-fixture';
const media = 'media_library';
const image = 'image_workspaces';
const state = 'state_manager';
const old = 'https://user:pass@example.com/reset/password?token=secret#hash';
const safe = 'https://example.com/';
const checkpoint = ['maintenance', `provenance-v1:${media}`];

let raw: IDBPDatabase;
let db: IDBPDatabase;

async function open() {
  raw = await openDB(name, 1, {
    upgrade(database) {
      database.createObjectStore(media, { keyPath: 'id' });
      database.createObjectStore(image, { keyPath: 'aggregateId' });
      database.createObjectStore('image_workspace_summaries', { keyPath: 'aggregateId' });
      database.createObjectStore(state, { keyPath: ['domain', 'key'] });
      database.createObjectStore('web_snapshots', { keyPath: 'id' });
    },
  });
  db = withIndexedRowProjections(raw);
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await open();
});

afterEach(() => {
  raw.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function readScans(spy: { mock: { contexts: unknown[] } }) {
  return spy.mock.contexts.map((store) => (store instanceof IDBObjectStore ? store.name : null));
}

function legacyId(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

async function seed(count: number) {
  const tx = raw.transaction(media, 'readwrite');
  await Promise.all(
    Array.from({ length: count }, (_, index) =>
      tx.store.put({
        id: legacyId(index),
        sourceUrl: old,
        sourceFavicon: null,
      })
    )
  );
  await tx.done;
}

it('keeps URL-shaped archive keys out of durable progress after a full page', async () => {
  await seed(127);
  const urlId = 'https://user:pass@example.test/invitation/fixture';
  await raw.put(media, { id: urlId, sourceUrl: old, sourceFavicon: null });
  await raw.put(media, { id: 'zz-later', sourceUrl: old, sourceFavicon: null });
  const abort = new AbortController();
  await runProvenanceUrlMaintenance(db, {
    signal: abort.signal,
    async mutate(step) {
      const result = await step();
      abort.abort();
      return result;
    },
  });
  await db.delete(media, urlId);
  await expect(raw.get(state, checkpoint)).resolves.toMatchObject({
    value: { after: legacyId(126) },
  });
  await runProvenanceUrlMaintenance(db);
  await expect(raw.get(media, 'zz-later')).resolves.toMatchObject({ sourceUrl: safe });
});

it('uses volatile bookmarks to finish a run whose keys cannot be persisted', async () => {
  const ids = Array.from(
    { length: 130 },
    (_, index) => `recording:https://example.test/legacy/${legacyId(index)}`
  );
  const tx = raw.transaction(media, 'readwrite');
  await Promise.all(ids.map((id) => tx.store.put({ id, sourceUrl: old, sourceFavicon: null })));
  await tx.done;
  const scan = vi.spyOn(IDBObjectStore.prototype, 'getAll');
  let pages = 0;

  await runProvenanceUrlMaintenance(db, {
    async mutate(step) {
      const result = await step();
      if (++pages === 1) expect(await raw.get(state, checkpoint)).toBeUndefined();
      return result;
    },
  });

  expect(readScans(scan)).toEqual([media, media, image]);
  await expect(raw.get(media, ids[129]!)).resolves.toMatchObject({ sourceUrl: safe });
  await expect(raw.get(state, checkpoint)).resolves.toMatchObject({ value: { complete: true } });
});

it('repairs legacy media and workspace provenance and preserves payloads and other stores', async () => {
  const blob = new Blob(['original']);
  const record = { id: 'legacy', blob, sourceUrl: old, sourceFavicon: 'file:///local' };
  const workspace = {
    aggregateId: 'image-1',
    sourceUrl: 'https://example.com/docs/readme?session=secret',
    document: { payload: ['unchanged'] },
  };
  const snapshot = { id: 'web', manifest: { source: { url: old } } };
  await raw.put(media, record);
  await raw.put(image, workspace);
  await raw.put('web_snapshots', snapshot);
  await raw.put(media, { id: 'missing', payload: 'keep' });

  await runProvenanceUrlMaintenance(db);

  const stored = await raw.get(media, record.id);
  expect(stored).toMatchObject({ sourceUrl: safe, sourceFavicon: null });
  expect(await stored.blob.text()).toBe('original');
  await expect(raw.get(image, workspace.aggregateId)).resolves.toMatchObject({
    ...workspace,
    sourceUrl: 'https://example.com/docs/readme',
  });
  await expect(raw.get('web_snapshots', snapshot.id)).resolves.toEqual(snapshot);
  await expect(raw.get(media, 'missing')).resolves.toMatchObject({
    payload: 'keep',
    sourceUrl: null,
    sourceFavicon: null,
  });
});

it('does not scan media and workspace rows again after completed provenance maintenance', async () => {
  await seed(130);
  await raw.put(image, { aggregateId: 'image-1', sourceUrl: old });
  await runProvenanceUrlMaintenance(db);
  raw.close();
  await open();
  const scan = vi.spyOn(IDBObjectStore.prototype, 'getAll');
  const mutate = vi.fn();

  await runProvenanceUrlMaintenance(db, { mutate });

  expect(readScans(scan)).toEqual([]);
  expect(mutate).not.toHaveBeenCalled();
  await expect(raw.get(state, checkpoint)).resolves.toMatchObject({ value: { complete: true } });
});

it('resumes a committed page and sanitizes new and recreated rows behind its cursor', async () => {
  await seed(130);
  const abort = new AbortController();
  await runProvenanceUrlMaintenance(db, {
    signal: abort.signal,
    async mutate(step) {
      const complete = await step();
      abort.abort();
      return complete;
    },
  });
  await expect(raw.get(state, checkpoint)).resolves.toMatchObject({
    value: { after: legacyId(127) },
  });
  await expect(raw.get(media, legacyId(0))).resolves.toMatchObject({ sourceUrl: safe });
  await expect(raw.get(media, legacyId(128))).resolves.toMatchObject({ sourceUrl: old });

  const edit = {
    id: legacyId(129),
    sourceUrl: 'https://new.example/docs?token=new',
    payload: 'newer',
  };
  await db.put(media, edit);
  await db.delete(media, legacyId(0));
  await db.add(media, { id: legacyId(0), sourceUrl: old, payload: 'recreated' });
  const tx = db.transaction(image, 'readwrite');
  await tx.store.put({ aggregateId: 'new-workspace', sourceUrl: old, document: 'restored' });
  await tx.done;
  const scan = vi.spyOn(IDBObjectStore.prototype, 'getAll');

  await runProvenanceUrlMaintenance(db);

  expect(readScans(scan)).toEqual([media, image]);
  expect(scan.mock.calls[0]?.[0]).toMatchObject({ lower: legacyId(127), lowerOpen: true });
  await expect(raw.get(media, legacyId(128))).resolves.toMatchObject({ sourceUrl: safe });
  await expect(raw.get(media, edit.id)).resolves.toMatchObject({
    ...edit,
    sourceUrl: 'https://new.example/docs',
  });
  await expect(raw.get(media, legacyId(0))).resolves.toMatchObject({
    sourceUrl: safe,
    payload: 'recreated',
  });
  await expect(raw.get(image, 'new-workspace')).resolves.toMatchObject({
    sourceUrl: safe,
    document: 'restored',
  });
});

it('rolls back a failed checkpoint write and retries the same rows', async () => {
  await seed(1);
  const put = IDBObjectStore.prototype.put;
  const fail = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?
  ) {
    if (this.name === state) throw new Error('checkpoint unavailable');
    return put.call(this, value, key);
  });

  await expect(runProvenanceUrlMaintenance(db)).rejects.toThrow('checkpoint unavailable');
  fail.mockRestore();
  await expect(raw.get(state, checkpoint)).resolves.toBeUndefined();
  await expect(raw.get(media, legacyId(0))).resolves.toMatchObject({ sourceUrl: old });

  await runProvenanceUrlMaintenance(db);

  await expect(raw.get(media, legacyId(0))).resolves.toMatchObject({ sourceUrl: safe });
  await expect(raw.get(state, checkpoint)).resolves.toMatchObject({ value: { complete: true } });
});

it('serializes concurrent maintenance runners and gives each store one scan', async () => {
  await seed(2);
  const second = withIndexedRowProjections(await openDB(name));
  const scan = vi.spyOn(IDBObjectStore.prototype, 'getAll');
  try {
    await Promise.all([runProvenanceUrlMaintenance(db), runProvenanceUrlMaintenance(second)]);
  } finally {
    second.close();
  }
  expect(readScans(scan)).toEqual([media, image]);
});

it('does not touch rows or progress when cancelled before the batch gets a permit', async () => {
  await seed(1);
  const abort = new AbortController();
  const scan = vi.spyOn(IDBObjectStore.prototype, 'getAll');
  await runProvenanceUrlMaintenance(db, {
    signal: abort.signal,
    mutate(step) {
      abort.abort();
      return step();
    },
  });
  expect(readScans(scan)).toEqual([]);
  await expect(raw.get(state, checkpoint)).resolves.toBeUndefined();
  await expect(raw.get(media, legacyId(0))).resolves.toMatchObject({ sourceUrl: old });
});

it('cannot resume an old admitted pass on a fresh database after erasure', async () => {
  await seed(130);
  const stale = db;
  let batches = 0;
  await expect(
    runProvenanceUrlMaintenance(stale, {
      async mutate(step) {
        if (++batches === 2) {
          raw.close();
          await deleteDB(name);
          await open();
          await db.add(media, { id: 'fresh', sourceUrl: old });
        }
        return step();
      },
    })
  ).rejects.toThrow();
  expect(batches).toBe(2);
  await expect(raw.get(state, checkpoint)).resolves.toBeUndefined();
  await expect(raw.get(media, 'fresh')).resolves.toMatchObject({ sourceUrl: safe });
});
