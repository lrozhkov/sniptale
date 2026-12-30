// @vitest-environment node
import { webcrypto } from 'node:crypto';
import { IDBKeyRange as FakeIDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  createAesGcmKeyMaterial,
  type encryptSecret,
} from '@sniptale/platform/security/local-secret-crypto';
import { encodeSyncWorkspaceMarker } from '../../../contracts/sync-workspace';
import {
  beginSyncConnectionAuthUpdate,
  commandSyncConnection,
  commitSyncConnectionAuthentication,
  enrollSyncWorkspaceConnection,
  loadSyncConnection,
  loadSyncConnectionAuthentication,
} from './store';
import { withSyncConnectionAdmissionLock } from './coordination';
import { createWebdavSecretProtectionParticipant } from './protection';
import { loadSyncWorkspaceSelection } from './workspace-selection';
import {
  beginSyncWorkspaceJoin,
  completeSyncWorkspaceJoin,
  createSyncWorkspaceJoin,
  revokeSyncWorkspaceJoin,
  type SyncWorkspaceJoin,
} from './workspace-join';
import {
  commandSyncWorkspaceAllocation,
  completeSyncWorkspaceMarker,
  createSyncWorkspaceAllocation,
  prepareSyncWorkspaceMarker,
  recordSyncWorkspaceAllocationRefusal,
  revokeSyncWorkspaceAllocation,
  type SyncWorkspaceAllocation,
} from './workspace-allocation';

const io = vi.hoisted(() => ({ database: vi.fn(), capture: vi.fn(), encrypt: vi.fn() }));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: io.database,
  capturePreparedDatabase: io.capture,
}));
vi.mock('@sniptale/platform/security/local-secret-crypto', async (original) => ({
  ...(await original<typeof import('@sniptale/platform/security/local-secret-crypto')>()),
  encryptSecret: io.encrypt,
}));
const policy = { version: 1, mode: 'on-demand' } as const;
const authentication = { kind: 'basic', username: 'alice', password: 'synthetic-password' };
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
let observeLock: ((name: string) => void) | null = null;
beforeEach(async () => {
  vi.clearAllMocks();
  observeLock = null;
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IDBKeyRange', FakeIDBKeyRange);
  const actual = await vi.importActual<
    typeof import('@sniptale/platform/security/local-secret-crypto')
  >('@sniptale/platform/security/local-secret-crypto');
  io.encrypt.mockImplementation(actual.encryptSecret);
  const pending = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', {
    locks: {
      request(name: string, options: unknown, callback: () => unknown) {
        observeLock?.(name);
        if (
          name === 'sniptale.secret-protection.writers' &&
          isRecord(options) &&
          options['mode'] === 'shared'
        )
          return Promise.resolve().then(callback);
        const result = (pending.get(name) ?? Promise.resolve()).then(callback);
        pending.set(
          name,
          result.catch(() => undefined)
        );
        return result;
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

function readyAllocation(): SyncWorkspaceAllocation {
  const spaceId = crypto.randomUUID();
  const bootstrapId = crypto.randomUUID();
  const marker = encodeSyncWorkspaceMarker(spaceId, bootstrapId);
  return {
    version: 2,
    kind: 'sync-workspace-allocation',
    key: 'workspace-allocation',
    provider: 'webdav',
    parentUrl: 'https://dav.example.test/selected/',
    rootUrl: `https://dav.example.test/selected/Sniptale-${bootstrapId}/`,
    accountId: 'alice',
    spaceId,
    bootstrapId,
    createdAt: 1,
    identity: { incarnation: crypto.randomUUID(), revision: 7 },
    phase: 'ready',
    marker: { text: marker.text, fingerprint: marker.identity.fingerprint },
  };
}

/** Private transaction snapshots publish only on done; erasure closes the captured handle. */
function setup() {
  const rows = new Map<string, Map<string, unknown>>([
    ['sync_capture', new Map()],
    ['image_workspaces', new Map()],
    ['sync_connection', new Map()],
    ['secret_protection', new Map()],
    ['sync_outbox', new Map()],
  ]);
  const allocation = readyAllocation();
  rows.get('sync_connection')!.set('workspace-allocation', structuredClone(allocation));
  let failAt = 0;
  let writes = 0;
  let failCommit = false;
  let aborts = 0;
  let drains = 0;
  const makeDatabase = () => {
    const database = {
      closed: false,
      async get(name: string, key: string) {
        if (database.closed) throw new DOMException('Closed database', 'InvalidStateError');
        const table = rows.get(name);
        if (!table) throw new Error('Unknown fixture store');
        return structuredClone(table.get(key));
      },
      transaction(stores: string[], mode: string) {
        if (database.closed) throw new DOMException('Closed database', 'InvalidStateError');
        const pending = structuredClone(rows);
        let aborted = false;
        let completed = false;
        return {
          abort() {
            aborted = true;
            aborts += 1;
          },
          objectStore(name: string) {
            if (!stores.includes(name)) throw new Error('Store outside transaction');
            const table = pending.get(name)!;
            return {
              get: async (key: string) => structuredClone(table.get(key)),
              getAll: async () => structuredClone([...table.values()]),
              count: async (range?: IDBKeyRange) =>
                range ? [...table.keys()].filter((key) => range.includes(key)).length : table.size,
              getAllKeys: async () => [...table.keys()],
              delete: async (key: string) => {
                if (mode !== 'readwrite') throw new Error('Readonly deletion');
                table.delete(key);
              },
              put: async (value: unknown) => {
                if (mode !== 'readwrite') throw new Error('Readonly write');
                writes += 1;
                if (writes === failAt) throw new Error('Sensitive backend failure');
                if (!isRecord(value) || typeof value['key'] !== 'string')
                  throw new Error('Invalid fixture row');
                table.set(value['key'], structuredClone(value));
              },
            };
          },
          get done() {
            if (aborted) {
              drains += 1;
              return Promise.reject(new DOMException('Aborted', 'AbortError'));
            }
            if (database.closed) return Promise.reject(new Error('Closed database'));
            if (mode === 'readwrite' && failCommit) {
              failCommit = false;
              return Promise.reject(new Error('Sensitive commit failure'));
            }
            if (!completed && mode === 'readwrite') {
              rows.clear();
              for (const [name, table] of pending) rows.set(name, table);
            }
            completed = true;
            return Promise.resolve();
          },
        };
      },
    };
    return database;
  };
  let database = makeDatabase();
  io.capture.mockImplementation(() => database);
  io.database.mockImplementation(async () => database);
  return {
    rows,
    allocation,
    source: { kind: 'allocation', identity: structuredClone(allocation.identity) },
    table: (name = 'sync_connection') => rows.get(name)!,
    failWrite(index: number) {
      failAt = index;
      writes = 0;
    },
    failCommit() {
      failCommit = true;
    },
    aborted: () => aborts,
    drained: () => drains,
    erase() {
      database.closed = true;
      for (const table of rows.values()) table.clear();
      database = makeDatabase();
    },
  };
}
function holdEncryption() {
  const entered = deferred();
  const release = deferred();
  io.encrypt.mockImplementationOnce(async (...args: Parameters<typeof encryptSecret>) => {
    entered.resolve();
    await release.promise;
    const actual = await vi.importActual<
      typeof import('@sniptale/platform/security/local-secret-crypto')
    >('@sniptale/platform/security/local-secret-crypto');
    return actual.encryptSecret(...args);
  });
  return { entered: entered.promise, release: release.resolve };
}
it('installs one complete enrollment from native ready evidence', async () => {
  const f = setup();
  const active = await enrollSyncWorkspaceConnection(f.source, authentication, policy);
  expect(active).toMatchObject({
    phase: 'active',
    storagePolicy: policy,
    identity: { revision: 1 },
    binding: {
      rootUrl: f.allocation.rootUrl,
      accountId: 'alice',
      spaceId: f.allocation.spaceId,
      connectionGeneration: 1,
    },
    workspace: {
      spaceId: f.allocation.spaceId,
      bootstrapId: f.allocation.bootstrapId,
      fingerprint: f.allocation.marker!.fingerprint,
    },
  });
  expect(f.table('sync_capture').get('profile')).toEqual({
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    spaceId: f.allocation.spaceId,
    connectionGeneration: 1,
    createdAt: active.binding.profileCreatedAt,
    checkpointIntervalMs: 300000,
  });
  expect([...f.table().keys()].sort()).toEqual([
    'connection',
    'credential',
    'workspace-allocation',
    'workspace-enrollment',
  ]);
  expect(f.table().get('workspace-allocation')).toEqual(f.allocation);
  expect(f.table().get('connection')).toEqual(active);
  expect(f.table().get('workspace-enrollment')).toMatchObject({
    connection: { storagePolicy: policy },
  });
  expect(await loadSyncConnectionAuthentication(active.identity)).toEqual(authentication);
  expect(JSON.stringify([...f.table().values()])).not.toContain(authentication.password);
  expect(io.database).toHaveBeenCalledTimes(2);
});
it('admits one complete enrollment for parallel writers', async () => {
  const f = setup();
  const [first, second] = await Promise.all([
    enrollSyncWorkspaceConnection(f.source, authentication, policy),
    enrollSyncWorkspaceConnection(
      f.source,
      { ...authentication, password: 'different-password' },
      policy
    ),
  ]);
  expect(second).toEqual(first);
  expect(first.storagePolicy).toEqual(policy);
  expect(f.table().get('connection')).toEqual(first);
  expect(f.table().get('workspace-enrollment')).toMatchObject({ connection: first });
  expect(f.table('sync_capture').size).toBe(1);
  expect(f.table().size).toBe(4);
  const resolved = await loadSyncConnectionAuthentication(first.identity);
  expect([authentication, { ...authentication, password: 'different-password' }]).toContainEqual(
    resolved
  );
});
it('replays the winning source without replacing credentials', async () => {
  const f = setup();
  const active = await enrollSyncWorkspaceConnection(f.source, authentication, policy);
  const before = structuredClone(f.rows);
  io.encrypt.mockClear();
  expect(
    await enrollSyncWorkspaceConnection(
      f.source,
      {
        ...authentication,
        password: 'replacement-password',
      },
      policy
    )
  ).toEqual(active);
  expect(io.encrypt).not.toHaveBeenCalled();
  expect(f.rows).toEqual(before);
  expect(await loadSyncConnectionAuthentication(active.identity)).toEqual(authentication);
});
it('replays current same-binding state after pause resume and auth rotation', async () => {
  const f = setup();
  const active = await enrollSyncWorkspaceConnection(f.source, authentication, policy);
  const paused = await commandSyncConnection(active.identity, 'pause');
  expect(await enrollSyncWorkspaceConnection(f.source, authentication, policy)).toEqual(paused);
  const resumed = await commandSyncConnection(paused.identity, 'resume');
  const reservation = await beginSyncConnectionAuthUpdate(resumed.binding, resumed.identity);
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  const rotated = await commitSyncConnectionAuthentication(reservation, {
    kind: 'bearer',
    accessToken: 'synthetic-token',
  });
  expect(rotated.workspace).toEqual(active.workspace);
  expect(await enrollSyncWorkspaceConnection(f.source, authentication, policy)).toEqual(rotated);
  expect(await loadSyncConnectionAuthentication(rotated.identity)).toEqual({
    kind: 'bearer',
    accessToken: 'synthetic-token',
  });
});
it.each([1, 2, 3, 4])('rolls back enrollment after write %s fails', async (index) => {
  const f = setup();
  const before = structuredClone(f.rows);
  f.failWrite(index);
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(f.rows).toEqual(before);
  expect(f.aborted()).toBe(1);
  expect(f.drained()).toBe(1);
  f.failWrite(0);
  expect((await enrollSyncWorkspaceConnection(f.source, authentication, policy)).phase).toBe(
    'active'
  );
});
it('aborts and drains failed enrollment before retry', async () => {
  const f = setup();
  const before = structuredClone(f.rows);
  f.failCommit();
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(f.rows).toEqual(before);
  expect(f.aborted()).toBe(1);
  expect(f.drained()).toBe(1);
  expect((await enrollSyncWorkspaceConnection(f.source, authentication, policy)).phase).toBe(
    'active'
  );
});
it('preserves ready evidence after crypto failure and permits retry', async () => {
  const f = setup();
  const before = structuredClone(f.rows);
  io.encrypt.mockRejectedValueOnce(new Error('Sensitive encryption failure'));
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(f.rows).toEqual(before);
  expect((await enrollSyncWorkspaceConnection(f.source, authentication, policy)).phase).toBe(
    'active'
  );
});
it.each(['stale', 'abandoned', 'marker', 'missing'] as const)(
  'refuses %s source evidence without repair',
  async (change) => {
    const f = setup();
    if (change === 'stale') f.source.identity.revision -= 1;
    if (change === 'abandoned')
      f.table().set('workspace-allocation', { ...f.allocation, phase: 'abandoned' });
    if (change === 'marker')
      f.table().set('workspace-allocation', {
        ...f.allocation,
        marker: { text: f.allocation.marker!.text, fingerprint: '0'.repeat(64) },
      });
    if (change === 'missing') f.table().delete('workspace-allocation');
    const before = structuredClone(f.rows);
    await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
      'refused'
    );
    expect(f.rows).toEqual(before);
    expect(io.encrypt).not.toHaveBeenCalled();
  }
);
it.each([
  { kind: 'join', identity: { incarnation: '11111111-1111-4111-8111-111111111111', revision: 1 } },
  { kind: 'allocation', identity: null },
  null,
  { kind: 'allocation', identity: {}, rootUrl: 'https://other.example.test/' },
])('refuses malformed or unsupported source %#', async (source) => {
  const f = setup();
  const before = structuredClone(f.rows);
  await expect(enrollSyncWorkspaceConnection(source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(f.rows).toEqual(before);
  expect(io.encrypt).not.toHaveBeenCalled();
});
it.each(['capture', 'outbox', 'profile', 'connection', 'credential', 'unrelated'] as const)(
  'refuses existing %s rows without adoption or cleanup',
  async (kind) => {
    const f = setup();
    const store =
      kind === 'capture' || kind === 'profile'
        ? 'sync_capture'
        : kind === 'outbox'
          ? 'sync_outbox'
          : 'sync_connection';
    f.table(store).set(kind, { key: kind, retained: 'original-data' });
    const before = structuredClone(f.rows);
    await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
      'refused'
    );
    expect(f.rows).toEqual(before);
    expect(io.encrypt).not.toHaveBeenCalled();
  }
);
it.each([
  'source',
  'receipt',
  'binding',
  'workspace',
  'credential',
  'incarnation',
  'native-account',
  'profile',
  'unrelated',
] as const)('refuses changed %s during receipt replay', async (change) => {
  const f = setup();
  const active = await enrollSyncWorkspaceConnection(f.source, authentication, policy);
  if (change === 'source')
    f.table().set('workspace-allocation', {
      ...f.allocation,
      identity: { ...f.allocation.identity, revision: f.allocation.identity.revision + 1 },
    });
  if (change === 'receipt') f.table().set('workspace-enrollment', { key: 'workspace-enrollment' });
  if (change === 'native-account')
    f.table().set('workspace-allocation', { ...f.allocation, accountId: 'bob' });
  if (change === 'profile') f.table('sync_capture').clear();
  if (change === 'unrelated') f.table().set('unrelated', { key: 'unrelated' });
  if (change === 'binding')
    f.table().set('connection', {
      ...active,
      binding: { ...active.binding, rootUrl: 'https://other.example.test/' },
    });
  if (change === 'workspace')
    f.table().set('connection', {
      ...active,
      workspace: { ...active.workspace, fingerprint: '0'.repeat(64) },
    });
  if (change === 'credential') f.table().delete('credential');
  if (change === 'incarnation')
    f.table().set('connection', {
      ...active,
      identity: { ...active.identity, incarnation: crypto.randomUUID() },
    });
  const before = structuredClone(f.rows);
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(f.rows).toEqual(before);
});
it.each(['revision', 'binding', 'capture', 'outbox'] as const)(
  'refuses delayed enrollment after %s during crypto',
  async (change) => {
    const f = setup();
    const held = holdEncryption();
    const pending = enrollSyncWorkspaceConnection(f.source, authentication, policy);
    await held.entered;
    if (change === 'revision')
      f.table().set('workspace-allocation', {
        ...f.allocation,
        identity: { ...f.allocation.identity, revision: f.allocation.identity.revision + 1 },
      });
    if (change === 'binding')
      f.table().set('workspace-allocation', { ...f.allocation, accountId: 'bob' });
    if (change === 'capture') f.table('sync_capture').set('retained', { key: 'retained' });
    if (change === 'outbox') f.table('sync_outbox').set('retained', { key: 'retained' });
    const before = structuredClone(f.rows);
    held.release();
    await expect(pending).rejects.toThrow('refused');
    expect(f.rows).toEqual(before);
  }
);
it('refuses delayed enrollment after source abandonment', async () => {
  const f = setup();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, authentication, policy);
  await held.entered;
  await revokeSyncWorkspaceAllocation(f.allocation.identity.incarnation);
  const before = structuredClone(f.rows);
  held.release();
  await expect(pending).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
});

it('keeps a concurrently published independent image when enabling sync enrollment', async () => {
  const f = setup();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, authentication, policy);
  await held.entered;
  const project = { aggregateId: 'project', sourceMediaId: 'original' };
  f.table('image_workspaces').set('project', project);
  held.release();
  await expect(pending).resolves.toMatchObject({ phase: 'active' });
  expect(f.table('image_workspaces').get('project')).toEqual(project);
});
it('cannot reopen erased and recreated storage after crypto', async () => {
  const f = setup();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, authentication, policy);
  await held.entered;
  f.erase();
  f.table().set('workspace-allocation', structuredClone(f.allocation));
  const before = structuredClone(f.rows);
  held.release();
  await expect(pending).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
  expect(io.database).not.toHaveBeenCalled();
});
it('captures the old handle before waiting for initial admission', async () => {
  const f = setup();
  const entered = deferred();
  const release = deferred();
  const blocker = withSyncConnectionAdmissionLock(async () => {
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  const pending = enrollSyncWorkspaceConnection(f.source, authentication, policy);
  expect(io.capture).toHaveBeenCalledTimes(1);
  f.erase();
  f.table().set('workspace-allocation', structuredClone(f.allocation));
  const before = structuredClone(f.rows);
  release.resolve();
  await blocker;
  await expect(pending).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
  expect(io.database).not.toHaveBeenCalled();
});
it('refuses recreation while final admission waits', async () => {
  const f = setup();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, authentication, policy);
  await held.entered;
  const entered = deferred();
  const release = deferred();
  const blocker = withSyncConnectionAdmissionLock(async () => {
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  const requested = deferred();
  observeLock = (name) => {
    if (name === 'sniptale.sync-connection.admission') requested.resolve();
  };
  held.release();
  await requested.promise;
  observeLock = null;
  f.erase();
  f.table().set('workspace-allocation', structuredClone(f.allocation));
  const before = structuredClone(f.rows);
  release.resolve();
  await blocker;
  await expect(pending).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
  expect(io.database).not.toHaveBeenCalled();
});
it('refuses cold enrollment without opening the database', async () => {
  const f = setup();
  io.capture.mockReturnValue(null);
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(io.database).not.toHaveBeenCalled();
  expect(io.encrypt).not.toHaveBeenCalled();
});
it('detaches inputs before asynchronous enrollment work', async () => {
  const f = setup();
  const callerSource = structuredClone(f.source);
  const callerAuth = structuredClone(authentication);
  const callerPolicy: { version: number; mode: string } = { ...policy };
  const pending = enrollSyncWorkspaceConnection(callerSource, callerAuth, callerPolicy);
  callerPolicy.version = 2;
  callerSource.identity.revision += 1;
  callerAuth.password = 'changed-password';
  const active = await pending;
  expect(active.storagePolicy).toEqual(policy);
  expect(await loadSyncConnectionAuthentication(active.identity)).toEqual(authentication);
});

function joined(retainAbandonedAllocation = false) {
  const f = setup();
  const workspace = {
    spaceId: f.allocation.spaceId,
    bootstrapId: f.allocation.bootstrapId,
    fingerprint: f.allocation.marker!.fingerprint,
  };
  const intent: SyncWorkspaceJoin = {
    version: 1,
    kind: 'sync-workspace-join',
    key: 'workspace-join',
    provider: 'webdav',
    rootUrl: 'https://dav.example.test/Existing-Space/',
    accountId: 'alice',
    createdAt: 2,
    identity: { incarnation: crypto.randomUUID(), revision: 3 },
    phase: 'ready',
    expected: workspace,
    workspace,
  };
  if (retainAbandonedAllocation)
    f.table().set('workspace-allocation', { ...f.allocation, phase: 'abandoned' });
  else f.table().delete('workspace-allocation');
  f.table().set(intent.key, structuredClone(intent));
  return { ...f, intent, source: { kind: 'join', identity: structuredClone(intent.identity) } };
}
it('replays joined enrollment without replacing credentials', async () => {
  const f = joined();
  const active = await enrollSyncWorkspaceConnection(f.source, authentication, policy);
  expect(active.binding.rootUrl).toBe(f.intent.rootUrl);
  expect(active.workspace).toEqual(f.intent.workspace);
  expect(f.table('sync_capture').size).toBe(1);
  const before = structuredClone(f.rows);
  io.encrypt.mockClear();
  expect(
    await enrollSyncWorkspaceConnection(
      f.source,
      {
        ...authentication,
        password: 'different-password',
      },
      policy
    )
  ).toEqual(active);
  expect(io.encrypt).not.toHaveBeenCalled();
  expect(f.rows).toEqual(before);
  expect(await loadSyncConnectionAuthentication(active.identity)).toEqual(authentication);
});
it('enrolls JOIN with retained abandoned allocation without adopting its root', async () => {
  const f = joined(true);
  const before = structuredClone(f.table().get('workspace-allocation'));
  const active = await enrollSyncWorkspaceConnection(f.source, authentication, policy);
  expect(active.binding.rootUrl).toBe(f.intent.rootUrl);
  expect(active.binding.rootUrl).not.toBe(f.allocation.rootUrl);
  expect(f.table().size).toBe(5);
  expect(f.table().get('workspace-allocation')).toEqual(before);
  expect(await enrollSyncWorkspaceConnection(f.source, authentication, policy)).toEqual(active);
});
it.each([1, 2, 3, 4])('preserves joined ready evidence after write %s fails', async (index) => {
  const f = joined();
  const before = structuredClone(f.rows);
  f.failWrite(index);
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(f.rows).toEqual(before);
  f.failWrite(0);
  expect((await enrollSyncWorkspaceConnection(f.source, authentication, policy)).workspace).toEqual(
    f.intent.workspace
  );
});
it('refuses joined publication after lifetime revocation during crypto', async () => {
  const f = joined();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, authentication, policy);
  await held.entered;
  await revokeSyncWorkspaceJoin(f.intent.identity.incarnation);
  const before = structuredClone(f.rows);
  held.release();
  await expect(pending).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
});
it('cannot enroll joined evidence in recreated storage after crypto', async () => {
  const f = joined();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, authentication, policy);
  await held.entered;
  f.erase();
  f.table().set('workspace-join', structuredClone(f.intent));
  const before = structuredClone(f.rows);
  held.release();
  await expect(pending).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
});
it('refuses a receipt whose source kind differs from the joined source', async () => {
  const f = joined();
  await enrollSyncWorkspaceConnection(f.source, authentication, policy);
  const receipt = f.table().get('workspace-enrollment');
  if (!isRecord(receipt)) throw new Error('Missing fixture receipt');
  f.table().set('workspace-enrollment', {
    ...receipt,
    source: { kind: 'allocation', identity: f.source.identity },
  });
  const before = structuredClone(f.rows);
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(f.rows).toEqual(before);
});
it.each(['planned', 'checking'])('refuses joined %s evidence before enrollment', async (phase) => {
  const f = joined();
  f.table().set('workspace-join', { ...f.intent, phase, workspace: null });
  const before = structuredClone(f.rows);
  await expect(enrollSyncWorkspaceConnection(f.source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  expect(f.rows).toEqual(before);
  expect(io.encrypt).not.toHaveBeenCalled();
});

it.each([
  undefined,
  null,
  {},
  { version: 2, mode: 'on-demand' },
  { version: 1, mode: 'full-download' },
  { version: 1, mode: 'on-demand', extra: true },
])(
  'refuses absent or malformed enrollment storage policy %# before writes',
  async (storagePolicy) => {
    const f = setup();
    const before = structuredClone(f.rows);
    await expect(
      enrollSyncWorkspaceConnection(f.source, authentication, storagePolicy)
    ).rejects.toThrow('refused');
    expect(f.rows).toEqual(before);
    expect(io.encrypt).not.toHaveBeenCalled();
  }
);

it('refuses malformed policy during receipt replay and preserves the winning policy and credential', async () => {
  const f = setup();
  const active = await enrollSyncWorkspaceConnection(f.source, authentication, policy);
  const before = structuredClone(f.rows);
  io.encrypt.mockClear();
  await expect(
    enrollSyncWorkspaceConnection(f.source, authentication, { version: 1, mode: 'unsupported' })
  ).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
  expect(io.encrypt).not.toHaveBeenCalled();
  expect(await enrollSyncWorkspaceConnection(f.source, authentication, { ...policy })).toEqual(
    active
  );
  expect(f.rows).toEqual(before);
});

const s3 = {
  endpoint: 'https://store.example.test',
  region: 'us-west-2',
  bucket: 'library',
  addressing: 'virtual',
};
const s3Join = {
  s3,
  accountId: 's3',
  rootUrl: 'https://library.store.example.test/selected/',
  expected: null,
};
const s3Keys = {
  kind: 's3',
  accessKeyId: 'synthetic-client',
  secretAccessKey: 'synthetic-secret+/=',
  sessionToken: 'synthetic-session+/=',
};
const replacementKeys = {
  kind: 's3',
  accessKeyId: 'replacement-client',
  secretAccessKey: 'replacement-secret',
};

function expectNoKeys(value: unknown) {
  const serialized = JSON.stringify(value);
  expect(serialized).not.toContain(s3Keys.accessKeyId);
  expect(serialized).not.toContain(s3Keys.secretAccessKey);
  expect(serialized).not.toContain(s3Keys.sessionToken);
}

async function checkedS3Join() {
  const f = setup();
  // An abandoned WebDAV plan can remain beside the new S3 intent.
  await commandSyncWorkspaceAllocation(f.allocation.identity, 'abandon');
  const planned = await createSyncWorkspaceJoin(s3Join);
  const checking = await beginSyncWorkspaceJoin(planned.identity);
  const workspace = encodeSyncWorkspaceMarker(crypto.randomUUID(), crypto.randomUUID()).identity;
  const intent = await completeSyncWorkspaceJoin(checking.identity, workspace);
  return { ...f, intent, source: { kind: 'join', identity: intent.identity } };
}

it('enrolls a checked S3 allocation and preserves its scope on credential rotation', async () => {
  const f = setup();
  f.table().clear();
  const location = { ...s3, addressing: 'path' };
  const parentUrl = 'https://store.example.test/library/%D0%90%20%2B%25/';
  const input = { parentUrl, accountId: 's3', s3: { ...location } };
  const opening = createSyncWorkspaceAllocation(input);
  input.s3.region = 'eu-west-1';
  const plan = await opening;
  const rootUrl = `${parentUrl}Sniptale-${plan.bootstrapId}/`;
  expect(plan).toMatchObject({
    provider: 's3',
    s3: location,
    parentUrl,
    rootUrl,
    phase: 'planned',
  });
  const allocated = await commandSyncWorkspaceAllocation(plan.identity, 'allocate');
  expect(allocated.phase).toBe('allocated');
  await expect(commandSyncWorkspaceAllocation(allocated.identity, 'confirm')).rejects.toThrow(
    'refused'
  );
  await expect(recordSyncWorkspaceAllocationRefusal(allocated.identity, 423)).rejects.toThrow(
    'refused'
  );
  const prepared = await prepareSyncWorkspaceMarker(allocated.identity);
  const publishing = await commandSyncWorkspaceAllocation(prepared.identity, 'publish-marker');
  const workspace = encodeSyncWorkspaceMarker(plan.spaceId, plan.bootstrapId).identity;
  const ready = await completeSyncWorkspaceMarker(publishing.identity, workspace);
  const source = { kind: 'allocation', identity: ready.identity };
  expect(await loadSyncWorkspaceSelection()).toMatchObject({ source, rootUrl, s3: location });
  await expect(enrollSyncWorkspaceConnection(source, authentication, policy)).rejects.toThrow(
    'refused'
  );
  const incoming = { ...s3Keys };
  const pending = enrollSyncWorkspaceConnection(source, incoming, policy);
  incoming.sessionToken = 'changed-after-submission';
  const active = await pending;
  expect(active.binding).toMatchObject({ provider: 's3', s3: location, rootUrl, accountId: 's3' });
  expect(active.workspace).toEqual(workspace);
  expect(await loadSyncConnectionAuthentication(active.identity)).toEqual(s3Keys);
  expectNoKeys([...f.table().values()]);
  expect(f.table().get('credential')).toMatchObject({
    cryptoKey: { extractable: false },
    envelope: { additionalData: { provider: 's3', ...location, rootUrl } },
  });
  const queued = { key: 'existing', operation: 'pending' };
  f.table('sync_outbox').set(queued.key, queued);
  const profile = structuredClone(f.table('sync_capture'));
  const paused = await commandSyncConnection(active.identity, 'pause');
  const reserved = await beginSyncConnectionAuthUpdate(paused.binding, paused.identity);
  await expect(commitSyncConnectionAuthentication(reserved, authentication)).rejects.toThrow(
    'refused'
  );
  const rotated = await commitSyncConnectionAuthentication(reserved, replacementKeys);
  expect(rotated).toMatchObject({ phase: 'paused', binding: active.binding, workspace });
  const resumed = await commandSyncConnection(rotated.identity, 'resume');
  await expect(loadSyncConnectionAuthentication(active.identity)).rejects.toThrow('refused');
  expect(await loadSyncConnectionAuthentication(resumed.identity)).toEqual(replacementKeys);
  expect(await enrollSyncWorkspaceConnection(source, s3Keys, policy)).toEqual(resumed);
  expect(f.table('sync_capture')).toEqual(profile);
  expect(f.table('sync_outbox').get(queued.key)).toEqual(queued);
});

it('preserves the winning S3 JOIN when a competing enrollment resumes', async () => {
  const f = await checkedS3Join();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, replacementKeys, policy);
  await held.entered;
  const { key } = await createAesGcmKeyMaterial();
  const profile = 'a'.repeat(64);
  const winner = await enrollSyncWorkspaceConnection(f.source, s3Keys, policy, key, profile);
  const before = structuredClone(f.rows);
  held.release();
  expect(await pending).toEqual(winner);
  expect(f.rows).toEqual(before);
  expect(f.table('secret_protection').get('control')).toMatchObject({
    participants: {
      webdav: { incarnation: winner.identity.incarnation, credentialId: winner.credentialId },
    },
  });
  expect(f.table().get('credential')).not.toHaveProperty('cryptoKey');
  await expect(loadSyncConnectionAuthentication(winner.identity)).rejects.toThrow('refused');
  expect(await loadSyncConnectionAuthentication(winner.identity, key, profile)).toEqual(s3Keys);
});

it('refuses delayed S3 enrollment after replacing JOIN at the same address', async () => {
  const f = await checkedS3Join();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, s3Keys, policy);
  await held.entered;
  const next = await createSyncWorkspaceJoin(s3Join, f.intent.identity);
  const checking = await beginSyncWorkspaceJoin(next.identity);
  const ready = await completeSyncWorkspaceJoin(checking.identity, f.intent.workspace);
  expect(ready.identity.revision).toBe(f.intent.identity.revision);
  expect(ready.identity.incarnation).not.toBe(f.intent.identity.incarnation);
  const before = structuredClone(f.rows);
  held.release();
  await expect(pending).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
});

it('refuses a changed S3 region during enrollment encryption', async () => {
  const f = await checkedS3Join();
  const held = holdEncryption();
  const pending = enrollSyncWorkspaceConnection(f.source, s3Keys, policy);
  await held.entered;
  f.table().set(f.intent.key, { ...f.intent, s3: { ...s3, region: 'eu-west-1' } });
  const before = structuredClone(f.rows);
  held.release();
  await expect(pending).rejects.toThrow('refused');
  expect(f.rows).toEqual(before);
});

it('retries a refused S3 JOIN without replacing the installed credential', async () => {
  const f = await checkedS3Join();
  const part = { key: 's3-part:synthetic' };
  f.table().set(part.key, part);
  await expect(enrollSyncWorkspaceConnection(f.source, s3Keys, policy)).rejects.toThrow('refused');
  f.table().delete(part.key);
  const ready = structuredClone(f.rows);
  f.failCommit();
  await expect(enrollSyncWorkspaceConnection(f.source, s3Keys, policy)).rejects.toThrow('refused');
  expect(f.rows).toEqual(ready);
  const active = await enrollSyncWorkspaceConnection(f.source, s3Keys, policy);
  expect(active.binding).toMatchObject({ s3, rootUrl: s3Join.rootUrl });
  expect(await loadSyncWorkspaceSelection()).toMatchObject({ s3, source: f.source });
  f.table().set(part.key, part);
  const before = structuredClone(f.rows);
  expect(await enrollSyncWorkspaceConnection(f.source, replacementKeys, policy)).toEqual(active);
  expect(f.rows).toEqual(before);
  expect(await loadSyncConnectionAuthentication(active.identity)).toEqual(s3Keys);
  f.table().set('s3-part;', { key: 's3-part;' });
  await expect(enrollSyncWorkspaceConnection(f.source, s3Keys, policy)).rejects.toThrow('refused');
});

it('rejects S3 credential and enrollment retargeting', async () => {
  const f = await checkedS3Join();
  const active = await enrollSyncWorkspaceConnection(f.source, s3Keys, policy);
  const { s3: location, ...intent } = f.intent;
  if (!location) throw new Error('Missing fixture location');
  const scope = {
    spaceId: active.binding.spaceId,
    profileCreatedAt: active.binding.profileCreatedAt,
    connectionGeneration: active.binding.connectionGeneration,
    accountId: 's3',
  };
  const changedRegion = {
    provider: 's3',
    rootUrl: s3Join.rootUrl,
    s3: { ...location, region: 'us-east-1' },
  };
  const addresses = [
    { provider: 'webdav', rootUrl: s3Join.rootUrl },
    changedRegion,
    { provider: 's3', s3, rootUrl: 'https://library.store.example.test/other/' },
    {
      provider: 's3',
      s3: { ...location, bucket: 'other' },
      rootUrl: 'https://other.store.example.test/selected/',
    },
    {
      provider: 's3',
      s3: { ...location, endpoint: 'https://other.example.test' },
      rootUrl: 'https://library.other.example.test/selected/',
    },
    {
      provider: 's3',
      s3: { ...location, addressing: 'path' },
      rootUrl: 'https://store.example.test/library/selected/',
    },
  ];
  for (const address of addresses) {
    const binding = { ...scope, ...address };
    await expect(beginSyncConnectionAuthUpdate(binding, active.identity)).rejects.toThrow(
      'refused'
    );
    f.table().set('connection', { ...active, binding });
    expect((await loadSyncConnection())?.binding).toEqual(binding);
    await expect(loadSyncConnectionAuthentication(active.identity)).rejects.toThrow('refused');
    f.table().set('connection', active);
    f.table().set(f.intent.key, { ...intent, ...address });
    await expect(enrollSyncWorkspaceConnection(f.source, s3Keys, policy)).rejects.toThrow(
      'refused'
    );
    f.table().set(f.intent.key, f.intent);
  }
  expect(await loadSyncConnectionAuthentication(active.identity)).toEqual(s3Keys);
  // Matching a modified public envelope to the changed address cannot authorize decryption.
  const credential = f.table().get('credential');
  if (
    !isRecord(credential) ||
    !isRecord(credential['envelope']) ||
    !isRecord(credential['envelope']['additionalData'])
  )
    throw new Error('Missing fixture envelope');
  f.table().set('connection', { ...active, binding: { ...scope, ...changedRegion } });
  f.table().set('credential', {
    ...credential,
    envelope: {
      ...credential['envelope'],
      additionalData: {
        ...credential['envelope']['additionalData'],
        region: changedRegion.s3.region,
      },
    },
  });
  await expect(loadSyncConnectionAuthentication(active.identity)).rejects.toThrow('refused');
});

it('keeps S3 credentials bound through protection changes and reset', async () => {
  const f = await checkedS3Join();
  const active = await enrollSyncWorkspaceConnection(f.source, s3Keys, policy);
  const owner = createWebdavSecretProtectionParticipant();
  expect(owner.id).toBe('webdav');
  const first = await createAesGcmKeyMaterial();
  const second = await createAesGcmKeyMaterial();
  const profile = 'a'.repeat(64);
  const nextProfile = 'b'.repeat(64);
  const protect = await owner.prepare({
    action: 'protect',
    sourceKey: null,
    targetKey: first.key,
    sourceProfileBinding: null,
    targetProfileBinding: profile,
  });
  expectNoKeys(protect);
  await owner.apply(protect);
  await expect(loadSyncConnectionAuthentication(active.identity)).rejects.toThrow('refused');
  expect(await loadSyncConnectionAuthentication(active.identity, first.key, profile)).toEqual(
    s3Keys
  );
  const rekey = await owner.prepare({
    action: 'rekey',
    sourceKey: first.key,
    targetKey: second.key,
    sourceProfileBinding: profile,
    targetProfileBinding: nextProfile,
  });
  expectNoKeys(rekey);
  await owner.apply(rekey);
  await expect(
    loadSyncConnectionAuthentication(active.identity, first.key, nextProfile)
  ).rejects.toThrow('refused');
  expect(await loadSyncConnectionAuthentication(active.identity, second.key, nextProfile)).toEqual(
    s3Keys
  );
  expect(f.table().get('credential')).not.toHaveProperty('cryptoKey');
  const paused = await commandSyncConnection(active.identity, 'pause');
  const reset = await owner.prepare({
    action: 'reset',
    sourceKey: null,
    targetKey: null,
    sourceProfileBinding: nextProfile,
    targetProfileBinding: null,
  });
  await owner.apply(reset);
  expect(f.table().has('credential')).toBe(false);
  const closed = await loadSyncConnection();
  expect(closed).toMatchObject({
    phase: 'updating-auth',
    binding: active.binding,
    workspace: active.workspace,
    pausedBeforeAuthUpdate: true,
  });
  await expect(beginSyncConnectionAuthUpdate(paused.binding, paused.identity)).rejects.toThrow(
    'refused'
  );
  const reservation = await beginSyncConnectionAuthUpdate(active.binding, closed?.identity);
  const rotated = await commitSyncConnectionAuthentication(reservation, replacementKeys);
  expect(rotated.phase).toBe('paused');
  const resumed = await commandSyncConnection(rotated.identity, 'resume');
  expect(await loadSyncConnectionAuthentication(resumed.identity)).toEqual(replacementKeys);
});
