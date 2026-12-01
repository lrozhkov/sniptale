import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { IDBFactory, IDBIndex } from 'fake-indexeddb';
import { openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import {
  DRAFT_EXPIRY_INDEX,
  DRAFT_EXPIRY_KEY_PATH,
} from '../infrastructure/indexed-db/row-index-contract';
import { createMediaLibraryEntry } from '../projects/index.test-support';
import { createLibraryLifecycle } from './contracts';
import { DRAFT_EXPIRY_PAGE_SIZE, readDraftCandidatePages } from './draft-candidates';

const mocks = vi.hoisted(() => ({ initDB: vi.fn() }));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: mocks.initDB,
}));

let db: IDBPDatabase;
const storeName = 'media_library';
const limit = { now: 100, ordinaryRetention: 30, videoRetention: 7, includeUnexpired: false };

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  db = withIndexedRowProjections(
    await openDB('expiry-fixture', 1, {
      upgrade(database) {
        database
          .createObjectStore(storeName, { keyPath: 'id' })
          .createIndex(DRAFT_EXPIRY_INDEX, DRAFT_EXPIRY_KEY_PATH);
      },
    })
  );
  mocks.initDB.mockResolvedValue(db);
});

afterEach(() => {
  db.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  mocks.initDB.mockReset();
});

function draft(id: string, updatedAt: number, recording = false) {
  return createMediaLibraryEntry({
    id,
    kind: recording ? 'recording' : 'image',
    source: recording ? { kind: 'recording', recordingId: id } : { kind: 'screenshot' },
    lifecycle: createLibraryLifecycle('temporary', updatedAt),
  });
}

async function readPages(options: Parameters<typeof readDraftCandidatePages>[0]) {
  const ids: string[][] = [];
  for await (const page of readDraftCandidatePages(options))
    ids.push(page.map((entry) => entry.id));
  return ids;
}

it('reads only the due groups and preserves all cutoff ties across bounded pages', async () => {
  const due = Array.from({ length: DRAFT_EXPIRY_PAGE_SIZE + 1 }, (_, index) =>
    draft(`due-${String(index).padStart(3, '0')}`, 70)
  );
  const tx = db.transaction(storeName, 'readwrite');
  await Promise.all([
    ...due.map((entry) => tx.store.put(entry)),
    tx.store.put({ ...draft('bad', 70), filename: undefined }),
    tx.store.put(draft('due-recording', 93, true)),
    tx.store.put(draft('new-recording', 94, true)),
    tx.store.put(draft('new-image', 71)),
    tx.store.put({ ...draft('legacy', 1), lifecycle: undefined }),
    tx.store.put({ ...draft('permanent', 1), lifecycle: createLibraryLifecycle('library', 1) }),
    tx.store.put({
      ...draft('trash', 1),
      lifecycle: { ...createLibraryLifecycle('temporary', 1), trashedAt: 10 },
    }),
  ]);
  await tx.done;
  const cursor = vi.spyOn(IDBIndex.prototype, 'openCursor');

  const pages = await readPages(limit);
  expect(pages.map((page) => page.length)).toEqual([63, 2, 1]);
  expect(pages.flat()).toEqual([...due.map((entry) => entry.id), 'due-recording']);
  expect(cursor).toHaveBeenCalledTimes(3);
});

it('excludes a trashed row and uses the restored clock and source group on replay', async () => {
  const original = draft('root', 70);
  await db.put(storeName, original);
  expect(await readPages(limit)).toEqual([['root']]);

  const trashed = { ...original, lifecycle: { ...original.lifecycle!, trashedAt: 100 } };
  await db.put(storeName, trashed);
  expect(await readPages(limit)).toEqual([]);

  const restored = draft('root', 95, true);
  await db.put(storeName, restored);
  expect(await readPages(limit)).toEqual([]);
  expect(await readPages({ ...limit, now: 102 })).toEqual([['root']]);
  expect(await db.get(storeName, 'root')).toMatchObject(restored);
});

it('allows explicit all-draft selection with expiry disabled and honors cancellation', async () => {
  const disabled = { ...limit, ordinaryRetention: null, videoRetention: null };
  await db.put(storeName, draft('ordinary', 100));
  await db.put(storeName, draft('video', 100, true));
  expect(await readPages(disabled)).toEqual([]);
  expect(mocks.initDB).not.toHaveBeenCalled();
  expect(await readPages({ ...disabled, includeUnexpired: true })).toEqual([['ordinary', 'video']]);
  const signal = AbortSignal.abort();
  expect(await readPages({ ...limit, includeUnexpired: true, signal })).toEqual([]);
});

it('excludes a draft restored between manual batches even if its new index key follows the boundary', async () => {
  const active = Array.from({ length: 65 }, (_, index) => draft(`active-${index}`, index + 1));
  const restoredLater = draft('already-in-trash', 1);
  const tx = db.transaction(storeName, 'readwrite');
  await Promise.all([
    ...active.map((entry) => tx.store.put(entry)),
    tx.store.put({
      ...restoredLater,
      lifecycle: { ...restoredLater.lifecycle!, trashedAt: 66 },
    }),
  ]);
  await tx.done;

  const pages = readDraftCandidatePages({ ...limit, includeUnexpired: true });
  const first = await pages.next();
  expect(first.value).toHaveLength(64);
  // The first move and both restores commit before the reader asks for the next batch.
  const moved = active[0]!;
  await db.put(storeName, { ...moved, lifecycle: { ...moved.lifecycle!, trashedAt: 101 } });
  await db.put(storeName, { ...moved, lifecycle: createLibraryLifecycle('temporary', 102) });
  await db.put(storeName, {
    ...restoredLater,
    lifecycle: createLibraryLifecycle('temporary', 103),
  });

  const later = [];
  for await (const page of pages) later.push(...page.map(({ id }) => id));
  expect(later).toEqual([active[64]!.id]);
});
