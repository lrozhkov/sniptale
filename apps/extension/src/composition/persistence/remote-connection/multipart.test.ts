// @vitest-environment node
import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeSyncWorkspaceMarker } from '../../../contracts/sync-workspace';
import {
  SYNC_CONNECTION_STORE,
  SYNC_CAPTURE_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { createMultipartJournal, readQueueUploadPage } from './multipart';
import type { SyncConnectionMetadata } from './model';

const spaceId = '10000000-0000-4000-8000-000000000001';
const bootstrapId = '20000000-0000-4000-8000-000000000002';
const credentialId = '30000000-0000-4000-8000-000000000003';
const connection: SyncConnectionMetadata = {
  kind: 'sync-connection',
  key: 'connection',
  version: 1,
  phase: 'active',
  updateNonce: null,
  credentialId,
  identity: { incarnation: '40000000-0000-4000-8000-000000000004', revision: 1 },
  binding: {
    provider: 's3',
    s3: { endpoint: 'https://store.example', bucket: 'sample', region: 'auto', addressing: 'path' },
    accountId: 's3',
    rootUrl: 'https://store.example/sample/app/',
    spaceId,
    profileCreatedAt: 1,
    connectionGeneration: 3,
  },
  workspace: encodeSyncWorkspaceMarker(spaceId, bootstrapId).identity,
};
const source = {
  operationId: 'op',
  objectId: 'file',
  sha256: 'a'.repeat(64),
  preparedSha256: 'b'.repeat(64),
  size: 20000000,
};
const remoteKey =
  'Files/' +
  bytesToHex(sha256(new TextEncoder().encode(spaceId))) +
  '/' +
  bootstrapId +
  '/file/movie.mp4';
const initial = { remoteKey, uploadId: 'upload-1', parts: [] };
const signal = new AbortController().signal;
let db: IDBPDatabase;
let hold: Promise<void> | null;
vi.mock('../infrastructure/indexed-db/core', () => ({ capturePreparedDatabase: () => db }));
beforeEach(async () => {
  hold = null;
  vi.stubGlobal('navigator', {
    locks: {
      async request(name: string, _mode: unknown, op: () => Promise<unknown>) {
        if (name === 'sniptale.sync-connection.admission' && hold) await hold;
        return op();
      },
    },
  });
  db = await openDB('multipart-' + crypto.randomUUID(), 1, {
    upgrade(database) {
      database.createObjectStore(SYNC_CONNECTION_STORE, { keyPath: 'key' });
      database.createObjectStore(SYNC_CAPTURE_STORE, { keyPath: 'key' });
    },
  });
  await db.put(SYNC_CAPTURE_STORE, {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 1,
    enabled: true,
    spaceId,
    connectionGeneration: 3,
  });
  await db.put(SYNC_CONNECTION_STORE, connection);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  db.close();
  await deleteDB(db.name);
});

it('keeps a single winner for concurrent part checkpoints', async () => {
  const first = createMultipartJournal(connection, source, remoteKey);
  const second = createMultipartJournal(connection, source, remoteKey);
  await first.commit(null, initial, signal);
  const left = { ...initial, parts: ['tag-A'] };
  const right = { ...initial, parts: ['tag-B'] };
  const results = await Promise.allSettled([
    first.commit(initial, left, signal),
    second.commit(initial, right, signal),
  ]);
  expect(results.map((item) => item.status)).toEqual(['fulfilled', 'rejected']);
  expect(await second.read(signal)).toEqual(left);
  await expect(second.commit(initial, null, signal)).rejects.toThrow('refused');
  await first.commit(left, null, signal);
  expect(await first.read(signal)).toBeNull();
});

it.each(['delete', 'replace', 'restore', 'recreate', 'pause'] as const)(
  'rejects stale parts after replacement or deletion (%s)',
  async (action) => {
    const journal = createMultipartJournal(connection, source, remoteKey);
    await journal.commit(null, initial, signal);
    let release!: () => void;
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waiting = journal.commit(initial, { ...initial, parts: ['late'] }, signal);
    if (action === 'delete') await db.clear(SYNC_CONNECTION_STORE);
    if (action === 'replace')
      await db.put(SYNC_CONNECTION_STORE, { ...connection, credentialId: crypto.randomUUID() });
    if (action === 'restore') await db.delete(SYNC_CAPTURE_STORE, 'profile');
    if (action === 'pause') await db.put(SYNC_CONNECTION_STORE, { ...connection, phase: 'paused' });
    if (action === 'recreate') {
      const current = {
        ...connection,
        identity: { ...connection.identity, incarnation: crypto.randomUUID() },
      };
      await db.put(SYNC_CONNECTION_STORE, current);
      expect(await createMultipartJournal(current, source, remoteKey).read(signal)).toBeNull();
    }
    release();
    await expect(waiting).rejects.toThrow('refused');
    expect(JSON.stringify(await db.getAll(SYNC_CONNECTION_STORE))).not.toContain('late');
  }
);
it('reuses an attempt key only for the same frozen source and fails closed on corruption', async () => {
  const journal = createMultipartJournal(connection, source, remoteKey);
  await journal.commit(null, initial, signal);
  const retry = remoteKey.replace(bootstrapId, crypto.randomUUID());
  expect(await createMultipartJournal(connection, source, retry).read(signal)).toEqual(initial);
  for (const change of [
    { operationId: 'op2' },
    { size: 42 },
    { preparedSha256: 'a'.repeat(64) },
    { sha256: 'f'.repeat(64) },
  ]) {
    expect(
      await createMultipartJournal(connection, { ...source, ...change }, retry).read(signal)
    ).toBeNull();
  }
  const rows = await db.getAll(SYNC_CONNECTION_STORE);
  const row = rows.find((item) => item.kind === 's3-multipart');
  await db.put(SYNC_CONNECTION_STORE, {
    ...row,
    remoteKey: remoteKey.replace('movie.mp4', 'other.mp4'),
  });
  await expect(journal.read(signal)).rejects.toThrow('refused');
});

it('selects only the current queue upload for cancellation', async () => {
  const repair = createMultipartJournal(connection, { ...source, repair: true }, remoteKey);
  await repair.commit(null, { ...initial, uploadId: 'repair' }, signal);
  const own = createMultipartJournal(connection, source, remoteKey);
  await own.commit(null, initial, signal);
  const page = await readQueueUploadPage(connection, signal);
  expect(page.map(({ saved }) => saved)).toEqual([initial]);
  const replaced = { ...connection, credentialId: crypto.randomUUID() };
  await db.put(SYNC_CONNECTION_STORE, replaced);
  expect(await readQueueUploadPage(replaced, signal)).toEqual([]);
  await expect(readQueueUploadPage(connection, signal)).rejects.toThrow('refused');
  await db.put(SYNC_CONNECTION_STORE, connection);
  const row = (await db.getAll(SYNC_CONNECTION_STORE)).find(
    (item) => item.uploadId === initial.uploadId
  );
  await db.put(SYNC_CONNECTION_STORE, { ...row, uploadId: 'different' });
  expect(await readQueueUploadPage(connection, signal)).toEqual([]);
  expect(await repair.read(signal)).toMatchObject({ uploadId: 'repair' });
});

it('advances a full upload page only after a successful scan and wraps at the end', async () => {
  const ids = Array.from({ length: 9 }, (_, i) => `op-${i}`);
  for (const operationId of ids) {
    const journal = createMultipartJournal(connection, { ...source, operationId }, remoteKey);
    await journal.commit(null, { ...initial, uploadId: operationId }, signal);
  }
  const first = await readQueueUploadPage(connection, signal);
  expect(first).toHaveLength(8);
  await expect(readQueueUploadPage(connection, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  });
  const last = await readQueueUploadPage(connection, signal);
  expect(last).toHaveLength(1);
  expect([...first, ...last].map((item) => item.operationId).sort()).toEqual(ids);
  const wrapped = await readQueueUploadPage(connection, signal);
  expect(wrapped.map((item) => item.operationId)).toEqual(first.map((item) => item.operationId));
});
