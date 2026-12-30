import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { openDB, deleteDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRenderIdentity } from '@sniptale/platform/security/render-link';
import { DB_VERSION } from '../infrastructure/indexed-db/core.stores';
import { handleDatabaseUpgrade } from '../infrastructure/indexed-db/upgrade/core';
import { readRenderTrust, replaceRenderTrust } from './render-trust';

let db: IDBPDatabase;
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: async () => db,
}));
beforeEach(async () => {
  db = await openDB(crypto.randomUUID(), DB_VERSION, { upgrade: handleDatabaseUpgrade });
});
afterEach(async () => {
  db.close();
  await deleteDB(db.name);
});
const signal = new AbortController().signal;
async function identity() {
  const { privateKey, publicKey } = await createRenderIdentity();
  return {
    privateKey,
    pair: {
      protocol: 'render-jobs-v1' as const,
      serverId: crypto.randomUUID(),
      challenge: crypto.randomUUID(),
      connectionId: crypto.randomUUID(),
      port: 3121,
      extensionId: 'a'.repeat(32),
      clientPublic: publicKey,
      serverPublic: (await createRenderIdentity()).publicKey,
      expiresAt: Date.now() + 60000,
    },
  };
}

it('rejects delayed trust writes after revocation and recreation', async () => {
  const value = await identity();
  const first = await replaceRenderTrust(null, value, signal);
  const revoked = await replaceRenderTrust(first.revision, null, signal);
  expect((await readRenderTrust()).value).toBeNull();
  const next = await identity();
  await replaceRenderTrust(revoked.revision, next, signal);
  await expect(replaceRenderTrust(first.revision, value, signal)).rejects.toThrow('stale');
  expect((await readRenderTrust()).value?.pair).toEqual(next.pair);
  const stopped = new AbortController();
  stopped.abort();
  await expect(replaceRenderTrust(undefined, null, stopped.signal)).rejects.toThrow();
  expect((await readRenderTrust()).value?.pair).toEqual(next.pair);
});

it('admits only the current pairing under concurrent writers', async () => {
  const a = await identity();
  const b = await identity();
  const results = await Promise.allSettled([
    replaceRenderTrust(null, a, signal),
    replaceRenderTrust(null, b, signal),
  ]);
  expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
  expect((await readRenderTrust()).value?.privateKey.extractable).toBe(false);
  await replaceRenderTrust(undefined, null, signal);
  await expect(replaceRenderTrust(null, a, signal)).rejects.toThrow('stale');
});

it('restores only the latest approved HTTPS origin after local trust is revoked', async () => {
  const local = await identity();
  const saved = await replaceRenderTrust(null, local, signal);
  const revoked = await replaceRenderTrust(saved.revision, null, signal);
  const other = await identity();
  const pair = { ...other.pair, httpsOrigin: 'https://render.example:8443' };
  const remote = { ...other, pair };
  await replaceRenderTrust(revoked.revision, remote, signal);
  await expect(replaceRenderTrust(saved.revision, local, signal)).rejects.toThrow('stale');
  expect((await readRenderTrust()).value?.pair).toEqual(pair);
  await expect(
    replaceRenderTrust(
      undefined,
      {
        ...other,
        pair: { ...pair, httpsOrigin: 'http://other.example' },
      },
      signal
    )
  ).rejects.toThrow();
  expect((await readRenderTrust()).value?.pair).toEqual(pair);
});
