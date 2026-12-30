import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMediaLibraryEntry } from '../../composition/persistence/projects/index.test-support';
import { runWithExclusivePersistenceMutationPermit } from '../../composition/persistence/infrastructure/mutation-barrier';
import { captureRootKey } from '../../composition/persistence/sync-capture/contracts';
import { parseSyncCaptureRecord } from '../../composition/persistence/sync-capture/guards';
import {
  queueOperationKey,
  parseSyncQueueOperation,
} from '../../composition/persistence/sync-capture/queue-model';
import {
  authorization,
  scope,
  deferred,
  createReconciliationFixture,
} from '../../composition/persistence/sync-capture/queue-reconciliation.test-support';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { projectSyncCatalog, syncCatalogRootKey, type CatalogAttempt } from './catalog-graph';
import { dispatchPreparedOutgoing } from './outgoing';
import { scanSyncCatalog } from './catalog';
import { createSyncDownloadAllowance } from './native-residency';
import { readVerifiedRemoteObjectBlob } from './remote-object-integrity';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import { assertConflictResolutionCurrent } from '../../composition/persistence/sync-capture/conflict-resolution';
import { loadPreparedOutgoingOperation } from '../../composition/persistence/sync-capture/outgoing';
import { resolveCatalogConflict } from './conflict-resolution';
import { createSyncAttempt, hashSyncText, parseSyncOperationText } from './wire-record';

const io = vi.hoisted(() => ({ prepared: vi.fn(), initialize: vi.fn(), readOriginal: vi.fn() }));
vi.mock('../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  capturePreparedDatabase: io.prepared,
  initDB: io.initialize,
}));
vi.mock('../../composition/persistence/assets', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/assets')>()),
  readAssetFile: io.readOriginal,
}));
const rootId = 'project-asset:source';
const rootKey = captureRootKey(scope.spaceId, 'media', rootId);
const stateKey = JSON.stringify(['root-state', rootKey]);
const commandId = '10000000-0000-4000-8000-000000000001';
const binary = {
  objectId: 'sync-object-000001',
  path: '_sniptale/assets/sync-object-000001/original.png',
  filename: 'original.png',
  mimeType: 'image/png',
  size: 3,
};
type Catalog = Parameters<typeof resolveCatalogConflict>[0]['catalog'];
async function attempt(
  id: string,
  kind: 'edit' | 'delete' = 'edit',
  parents: string[] = [],
  attemptId: string = crypto.randomUUID()
): Promise<CatalogAttempt> {
  const envelope =
    kind === 'delete'
      ? null
      : parseRootEnvelope({
          descriptor: {
            rootKind: 'media',
            rootId,
            mediaSubtype: 'library-item',
            metadataPath: 'Metadata/sync-root.json',
            objectCount: 1,
            totalBytes: 3,
          },
          metadata: {
            entry: createMediaLibraryEntry({
              id: rootId,
              filename: `${id}.png`,
              source: { kind: 'project-asset', projectAssetId: 'source' },
              mimeType: 'image/png',
              size: 3,
              workspaceRevision: 0,
              lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
            }),
            originalObjectId: binary.objectId,
            projectAsset: { id: 'source', mimeType: 'image/png', size: 3, createdAt: 1 },
          },
          objects: [binary],
        });
  const operationText = JSON.stringify({
    format: 'sniptale-sync-operation',
    version: 1,
    spaceId: scope.spaceId,
    operationId: id,
    rootKind: 'media',
    rootId,
    kind,
    parents,
    dependencies: [],
    envelope,
    objects: kind === 'delete' ? [] : [{ objectId: binary.objectId, sha256: hashSyncText('abc') }],
  });
  const operation = await parseSyncOperationText(operationText);
  return {
    ...(await createSyncAttempt(operationText, attemptId)),
    operationText,
    operation,
  };
}
function catalog(records: CatalogAttempt[]): Catalog {
  return { ...projectSyncCatalog(scope.spaceId, records), invalid: [], metadataBytes: 0, pages: 1 };
}
async function setup(rightKind: 'edit' | 'delete' = 'edit') {
  const f = createReconciliationFixture();
  io.prepared.mockReturnValue(f.database);
  io.initialize.mockResolvedValue(f.database);
  const state = {
    version: 1,
    kind: 'root-state',
    key: stateKey,
    createdAt: 1,
    spaceId: scope.spaceId,
    rootKind: 'media',
    rootId,
    rootKey,
    generation: 4,
    basis: ['base'],
  };
  f.table('sync_capture').set(stateKey, state);
  const base = await attempt('base');
  const left = await attempt('left', 'edit', ['base'], '10000000-0000-4000-8000-000000000011');
  const right = await attempt('right', rightKind, ['base']);
  const records = [base, left, right];
  const graph = catalog(records);
  const bodies = new Map<string, Blob>();
  const get = (key: string) => {
    const body = bodies.get(key);
    if (!body) throw new SyncRemoteError('missing');
    return body;
  };
  const remote = {
    list: vi.fn<SyncRemoteStore['list']>(async (prefix) => ({
      objects: [...bodies]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, body]) => ({ key, size: body.size })),
      prefixes: [],
      nextCursor: null,
    })),
    stat: vi.fn<SyncRemoteStore['stat']>(async (key) => ({ size: get(key).size })),
    read: vi.fn<SyncRemoteStore['read']>(async (key) => get(key).stream()),
    write: vi.fn<SyncRemoteStore['write']>(async (key, body) => {
      if (key.startsWith('Files/') || bodies.has(key)) throw new Error('Unexpected file write.');
      bodies.set(key, body);
    }),
  };
  function args(selected = left) {
    return {
      catalog: graph,
      remote,
      signal: new AbortController().signal,
      downloadAllowance: createSyncDownloadAllowance(),
      scope,
      authorization,
      operationId: commandId,
      expectedHeads: ['left', 'right'],
      selection: {
        rootKind: 'media' as const,
        rootId,
        operationId: selected.operation.operationId,
        sourceDigest: hashSyncText(selected.operationText),
      },
    };
  }
  return { ...f, state, records, graph, left, right, args, remote, bodies };
}

async function repairedConflict() {
  const f = await setup('delete');
  const repeated = await createSyncAttempt(
    f.left.operationText,
    '20000000-0000-4000-8000-000000000012',
    f.left.objects
  );
  const repaired = await createSyncAttempt(
    f.left.operationText,
    '30000000-0000-4000-8000-000000000013'
  );
  for (const entry of f.records) {
    const record = await createSyncAttempt(entry.operationText, entry.attemptId, entry.objects);
    f.bodies.set(record.recordKey, new Blob([record.recordText]));
  }
  for (const record of [repaired, repeated])
    f.bodies.set(record.recordKey, new Blob([record.recordText]));
  const oldKey = f.left.objects[0]!.remoteKey;
  const newKey = repaired.objects[0]!.remoteKey;
  f.bodies.set(newKey, new Blob(['abc']));
  const args = f.args();
  args.catalog = await scanSyncCatalog(f.remote, scope.spaceId, args.signal);
  f.remote.read.mockClear();
  return { ...f, args, oldKey, newKey, repaired };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IDBKeyRange', {
    bound: (lower: string, upper: string) => ({ lower, upper, lowerOpen: false, upperOpen: false }),
  });
  io.readOriginal.mockRejectedValue(new Error('Originals are unavailable'));
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('Original bodies must not be downloaded');
    })
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['edit', 'delete'] as const)(
  'resolves edit/%s by retaining the selected version over both exact heads without original reads',
  async (rightKind) => {
    const f = await setup(rightKind);
    expect(f.graph.roots.get(syncCatalogRootKey('media', rootId))).toMatchObject({
      heads: ['left', 'right'],
      conflict: true,
    });
    const originals = structuredClone(f.table('media_library'));
    const operation = await resolveCatalogConflict(f.args());
    if (operation.phase !== 'prepared') throw new Error('Expected prepared decision');
    const logical = await parseSyncOperationText(operation.prepared.recordText);
    expect(logical).toMatchObject({
      operationId: commandId,
      kind: 'restore',
      parents: ['left', 'right'],
      envelope: f.left.operation.envelope,
      objects: f.left.operation.objects,
    });
    expect(operation.prepared.objects).toEqual([]);
    expect(operation.prepared.retainedObjects).toEqual(f.left.objects);
    expect(JSON.stringify(operation)).not.toContain('"ref":');
    expect(f.table('asset_refs').size).toBe(0);
    expect(f.table('asset_owners').size).toBe(0);
    expect(f.table('media_library')).toEqual(originals);
    expect(f.table('sync_capture').get(stateKey)).toEqual(f.state);
    expect(
      parseSyncQueueOperation(f.table('sync_outbox').get(queueOperationKey(scope, commandId)))
    ).toMatchObject({ status: 'queued', operationId: commandId });
    const published = await createSyncAttempt(
      operation.prepared.recordText,
      crypto.randomUUID(),
      operation.prepared.retainedObjects
    );
    const resolvedGraph = catalog([
      ...f.records,
      { ...published, operationText: operation.prepared.recordText, operation: logical },
    ]);
    expect(resolvedGraph.roots.get(syncCatalogRootKey('media', rootId))).toMatchObject({
      heads: [commandId],
      conflict: false,
      deleted: false,
    });
    expect(resolvedGraph.operations.has('left')).toBe(true);
    expect(resolvedGraph.operations.has('right')).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(f.remote.read).not.toHaveBeenCalled();
  }
);

it.each(['missing', 'short', 'long', 'corrupt'] as const)(
  'publishes the repaired copy after a concurrent deletion when the earlier copy is %s',
  async (kind) => {
    const f = await repairedConflict();
    const bodies = { short: 'ab', long: 'abcd', corrupt: 'xyz' };
    if (kind !== 'missing') f.bodies.set(f.oldKey, new Blob([bodies[kind]]));
    const { remote, args } = f;
    args.downloadAllowance = createSyncDownloadAllowance({ maxBytes: 6, maxObjects: 2 });
    const decision = await resolveCatalogConflict(args);
    if (decision.phase !== 'prepared') throw new Error('Expected prepared resolution');
    expect(decision.prepared.retainedObjects).toEqual(f.repaired.objects);
    expect(remote.read.mock.calls.map(([key]) => key)).toEqual([f.oldKey, f.newKey]);
    const prepared = await loadPreparedOutgoingOperation(scope.spaceId, commandId);
    if (!prepared) throw new Error('Missing prepared resolution');
    const published = await dispatchPreparedOutgoing(
      scope.spaceId,
      commandId,
      remote,
      args.signal,
      {
        catalog: args.catalog,
        beforePublish: () => assertConflictResolutionCurrent(prepared),
      }
    );
    expect(published.objects).toEqual(f.repaired.objects);
    expect(remote.write.mock.calls.map(([key]) => key)).toEqual([published.recordKey]);
    expect(remote.stat.mock.calls.map(([key]) => key)).toEqual([f.newKey]);
    expect(io.readOriginal).not.toHaveBeenCalled();

    const fresh = new AbortController().signal;
    const scanned = await scanSyncCatalog(remote, scope.spaceId, fresh);
    expect(scanned.invalid).toEqual([]);
    expect(scanned.roots.get(syncCatalogRootKey('media', rootId))).toMatchObject({
      heads: [commandId],
      deleted: false,
      conflict: false,
    });
    const received = scanned.operations.get(commandId)!;
    expect(received.operation).toEqual({
      ...f.left.operation,
      kind: 'restore',
      operationId: commandId,
      parents: ['left', 'right'],
    });
    const object = received.operation.envelope!.objects[0]!;
    const restored = await readVerifiedRemoteObjectBlob(
      remote,
      received.attempts[0]!.objects[0]!.remoteKey,
      {
        size: object.size,
        sha256: received.operation.objects[0]!.sha256,
        mimeType: object.mimeType,
        maxBytes: binary.size,
      },
      fresh
    );
    expect(await restored.text()).toBe('abc');
    expect(scanned.operations.get('left')?.attempts).toHaveLength(3);
    expect(scanned.operations.has('right')).toBe(true);
  }
);

it('retains shared file keys across duplicate manifests without spending a download', async () => {
  const f = await repairedConflict();
  f.bodies.delete(f.repaired.recordKey);
  f.bodies.set(f.oldKey, new Blob(['abc']));
  f.args.catalog = await scanSyncCatalog(f.remote, scope.spaceId, f.args.signal);
  f.remote.read.mockClear();
  const reserveObject = vi.fn();
  const decision = await resolveCatalogConflict({
    ...f.args,
    downloadAllowance: { reserveObject },
  });
  expect(decision).toMatchObject({ prepared: { retainedObjects: f.left.objects } });
  expect(f.remote.read).not.toHaveBeenCalled();
  expect(reserveObject).not.toHaveBeenCalled();
});

it.each(['record-key', 'mapping', 'operation-text', 'foreign-space'] as const)(
  'refuses a substituted %s before reading an alternative or committing a resolution',
  async (change) => {
    const f = await repairedConflict();
    const before = structuredClone(f.rows);
    const selected = f.args.catalog.operations.get('left')!;
    const alternative = selected.attempts.at(-1)!;
    if (change === 'record-key') alternative.recordKey += '-changed';
    if (change === 'mapping') alternative.objects[0]!.remoteKey = f.oldKey;
    if (change === 'operation-text') alternative.operationText = f.right.operationText;
    if (change === 'foreign-space') selected.operation.spaceId = 'other';
    await expect(resolveCatalogConflict(f.args)).rejects.toMatchObject({
      code: 'selection-changed',
    });
    expect(f.remote.read).not.toHaveBeenCalled();
    expect(f.rows).toEqual(before);
  }
);

it('keeps resolution retryable when every distinct file is unavailable', async () => {
  const f = await repairedConflict();
  f.bodies.set(f.newKey, new Blob(['bad']));
  const before = structuredClone(f.rows);
  await expect(resolveCatalogConflict(f.args)).rejects.toMatchObject({ code: 'missing' });
  expect(f.rows).toEqual(before);
  expect(f.remote.read.mock.calls.map(([key]) => key)).toEqual([f.oldKey, f.newKey]);
  f.bodies.set(f.newKey, new Blob(['abc']));
  const retried = { ...f.args, downloadAllowance: createSyncDownloadAllowance() };
  const decision = await resolveCatalogConflict(retried);
  expect(decision).toMatchObject({ prepared: { retainedObjects: f.repaired.objects } });
  f.remote.read.mockClear();
  expect(await resolveCatalogConflict(retried)).toEqual(decision);
  expect(f.remote.read).not.toHaveBeenCalled();
  expect(f.remote.write).not.toHaveBeenCalled();
});

it.each(['temporary', 'transport', 'authentication', 'access-denied', 'cancelled'] as const)(
  'preserves %s without trying a later physical copy or enqueuing a decision',
  async (code) => {
    const f = await repairedConflict();
    const before = structuredClone(f.rows);
    const failure = new SyncRemoteError(code);
    f.remote.read.mockRejectedValueOnce(failure);
    await expect(resolveCatalogConflict(f.args)).rejects.toBe(failure);
    expect(f.remote.read.mock.calls.map(([key]) => key)).toEqual([f.oldKey]);
    expect(f.rows).toEqual(before);
  }
);

it('does not classify transport loss during a partial GET as a damaged file', async () => {
  const f = await repairedConflict();
  const before = structuredClone(f.rows);
  const failure = new SyncRemoteError('transport');
  let sent = false;
  f.remote.read.mockResolvedValueOnce(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) controller.error(failure);
        else {
          controller.enqueue(new Uint8Array([97]));
          sent = true;
        }
      },
    })
  );
  await expect(resolveCatalogConflict(f.args)).rejects.toBe(failure);
  expect(f.remote.read.mock.calls.map(([key]) => key)).toEqual([f.oldKey]);
  expect(f.rows).toEqual(before);
});

it('charges failed reads to the shared allowance before requesting an alternative', async () => {
  const f = await repairedConflict();
  const before = structuredClone(f.rows);
  f.args.downloadAllowance = createSyncDownloadAllowance({ maxBytes: 5, maxObjects: 2 });
  await expect(resolveCatalogConflict(f.args)).rejects.toThrow('download allowance exceeded');
  expect(f.remote.read.mock.calls.map(([key]) => key)).toEqual([f.oldKey]);
  expect(f.rows).toEqual(before);
});

it.each(['deletion', 'restore', 'recreation', 'connection recreation', 'abort'] as const)(
  'refuses a delayed copy check after local %s',
  async (kind) => {
    const f = await repairedConflict();
    const controller = new AbortController();
    const entered = deferred();
    const release = deferred();
    f.remote.read.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return new Blob(['abc']).stream();
    });
    const pending = resolveCatalogConflict({ ...f.args, signal: controller.signal });
    const refusal = expect(pending).rejects.toThrow();
    await Promise.race([entered.promise, refusal]);
    expect(f.remote.read).toHaveBeenCalledOnce();
    if (kind === 'abort') controller.abort();
    else if (kind === 'connection recreation') {
      f.table('sync_connection').set('connection', {
        ...f.connection,
        identity: { ...authorization, incarnation: '33333333-3333-4333-8333-333333333333' },
      });
    } else {
      const current = f.table('sync_capture');
      current.set(stateKey, { ...f.state, generation: 5, deleted: true, basis: ['deleted'] });
      if (kind !== 'deletion') {
        current.set(stateKey, {
          ...f.state,
          generation: 6,
          basis: kind === 'restore' ? ['restored'] : f.state.basis,
        });
      }
    }
    const before = structuredClone(f.rows);
    release.resolve();
    await refusal;
    expect(f.rows).toEqual(before);
    expect(f.remote.write).not.toHaveBeenCalled();
  }
);

it('resolves delete/edit to the selected deletion while retaining both histories', async () => {
  const f = await setup('delete');
  const operation = await resolveCatalogConflict(f.args(f.right));
  if (operation.phase !== 'prepared') throw new Error('Expected prepared deletion');
  const logical = await parseSyncOperationText(operation.prepared.recordText);
  expect(logical).toMatchObject({
    kind: 'delete',
    parents: ['left', 'right'],
    envelope: null,
    objects: [],
  });
  expect(operation.prepared).toMatchObject({ objects: [], retainedObjects: [] });
  const published = await createSyncAttempt(operation.prepared.recordText, crypto.randomUUID());
  const graph = catalog([
    ...f.records,
    { ...published, operationText: operation.prepared.recordText, operation: logical },
  ]);
  expect(graph.roots.get(syncCatalogRootKey('media', rootId))).toMatchObject({
    heads: [commandId],
    conflict: false,
    deleted: true,
  });
  expect(graph.operations.has('left') && graph.operations.has('right')).toBe(true);
  expect(f.table('sync_capture').get(stateKey)).toEqual(f.state);
  expect(fetch).not.toHaveBeenCalled();
});

it('replays one logical command after remote heads change without replacing its captured decision', async () => {
  const f = await setup();
  const first = await resolveCatalogConflict(f.args());
  const newer = await attempt('newer', 'edit', ['left']);
  const before = structuredClone(f.rows);
  expect(
    await resolveCatalogConflict({ ...f.args(), catalog: catalog([...f.records, newer]) })
  ).toEqual(first);
  expect(f.rows).toEqual(before);
});

it.each([
  'heads',
  'digest',
  'local-basis',
  'blocked',
  'invalid',
  'duplicate-heads',
  'pending',
  'quarantined',
  'invalidOperations',
] as const)('refuses %s turnover before creating a resolution or queue row', async (kind) => {
  const f = await setup();
  const args = f.args();
  if (kind === 'heads')
    args.catalog = catalog([...f.records, await attempt('newer', 'edit', ['left'])]);
  if (kind === 'digest') args.selection.sourceDigest = 'f'.repeat(64);
  if (kind === 'local-basis')
    f.table('sync_capture').set(stateKey, {
      ...f.state,
      generation: 5,
      basis: ['unpublished-local'],
    });
  if (kind === 'blocked')
    args.catalog.roots.get(syncCatalogRootKey('media', rootId))!.blocked = true;
  if (kind === 'invalid')
    args.catalog.invalid.push({ key: 'invalid-manifest', code: 'invalid-manifest' });
  if (kind === 'duplicate-heads') args.expectedHeads = ['left', 'left'];
  if (kind === 'pending' || kind === 'quarantined' || kind === 'invalidOperations')
    args.catalog[kind].push('left');
  const before = structuredClone(f.rows);
  await expect(resolveCatalogConflict(args)).rejects.toMatchObject({ code: 'selection-changed' });
  expect(f.rows).toEqual(before);
});

it('preserves a native write accepted after decision observation and before queue admission', async () => {
  const f = await setup();
  const reached = deferred();
  const release = deferred();
  const blocker = runWithExclusivePersistenceMutationPermit(async () => {
    reached.resolve();
    await release.promise;
  });
  await reached.promise;
  const observed = deferred();
  const transaction = f.database.transaction.bind(f.database);
  vi.spyOn(f.database, 'transaction').mockImplementation((stores, mode) => {
    const tx = transaction(stores, mode);
    if (mode === 'readonly') observed.resolve();
    return tx;
  });
  const pending = resolveCatalogConflict(f.args());
  const refusal = expect(pending).rejects.toThrow('native selection changed');
  await observed.promise;
  // The read transaction has captured the previous generation, while native commit will reload it.
  f.table('sync_capture').set(stateKey, { ...f.state, generation: 5, basis: ['local-new'] });
  release.resolve();
  await blocker;
  await refusal;
  expect(f.table('sync_capture').get(stateKey)).toMatchObject({
    generation: 5,
    basis: ['local-new'],
  });
  expect(f.table('sync_outbox').has(queueOperationKey(scope, commandId))).toBe(false);
});

it('retries after an atomic native quota refusal with the same logical operation and retained mappings', async () => {
  const f = await setup();
  f.failNextProgressWrite();
  const before = structuredClone(f.rows);
  await expect(resolveCatalogConflict(f.args())).rejects.toMatchObject({
    name: 'QuotaExceededError',
  });
  expect(f.rows).toEqual(before);
  const accepted = await resolveCatalogConflict(f.args());
  const rows = structuredClone(f.rows);
  expect(await resolveCatalogConflict(f.args())).toEqual(accepted);
  expect(f.rows).toEqual(rows);
  expect(fetch).not.toHaveBeenCalled();
});

it('publishes retained references and replays the compacted receipt after heads change', async () => {
  const f = await setup();
  const operation = await resolveCatalogConflict(f.args());
  if (operation.phase !== 'prepared') throw new Error('Expected prepared resolution');
  const manifests = new Map<string, Blob>();
  const read = vi.fn<SyncRemoteStore['read']>(async (key) => {
    const value = manifests.get(key);
    if (!value) throw new Error('An original body was requested');
    return value.stream();
  });
  const write = vi.fn<SyncRemoteStore['write']>(async (key, body) => {
    if (key.startsWith('Files/')) throw new Error('Resolution attempted to upload original bytes');
    manifests.set(key, body);
  });
  const remote: SyncRemoteStore = {
    list: vi.fn(async () => ({ objects: [], prefixes: [], nextCursor: null })),
    stat: vi.fn(async () => ({ size: binary.size })),
    read,
    write,
  };
  const published = await dispatchPreparedOutgoing(
    scope.spaceId,
    commandId,
    remote,
    new AbortController().signal
  );
  expect(published.objects).toEqual(f.left.objects);
  expect(write).toHaveBeenCalledOnce();
  expect(write.mock.calls[0]?.[0]).toBe(published.recordKey);
  expect(read.mock.calls.map(([key]) => key)).toEqual([published.recordKey]);
  expect(remote.stat).toHaveBeenCalledWith(f.left.objects[0]!.remoteKey, expect.any(AbortSignal));
  expect(io.readOriginal).not.toHaveBeenCalled();
  const compacted = parseSyncCaptureRecord(f.table('sync_capture').get(operation.key));
  expect(compacted).toMatchObject({ phase: 'published', objects: [] });
  expect(JSON.stringify(compacted)).not.toContain('recordText');
  expect(f.table('sync_capture').get(stateKey)).toEqual(f.state);
  const newHead = await attempt('new-head', 'edit', ['left']);
  const before = structuredClone(f.rows);
  expect(
    await resolveCatalogConflict({ ...f.args(), catalog: catalog([...f.records, newHead]) })
  ).toEqual(compacted);
  expect(f.rows).toEqual(before);
});

it('retains an uncommitted resolution after remote refusal and retries with the same logical bytes', async () => {
  const f = await setup();
  const operation = await resolveCatalogConflict(f.args());
  if (operation.phase !== 'prepared') throw new Error('Expected prepared resolution');
  const manifest = new Map<string, Blob>();
  const write = vi.fn<SyncRemoteStore['write']>(async (key, body) => {
    manifest.set(key, body);
  });
  const remote: SyncRemoteStore = {
    list: vi.fn(async () => ({ objects: [], prefixes: [], nextCursor: null })),
    stat: vi
      .fn<SyncRemoteStore['stat']>()
      .mockRejectedValueOnce(new SyncRemoteError('temporary'))
      .mockResolvedValue({ size: 3 }),
    read: vi.fn(async (key) => {
      const body = manifest.get(key);
      if (!body) throw new Error('Original body requested');
      return body.stream();
    }),
    write,
  };
  await expect(
    dispatchPreparedOutgoing(scope.spaceId, commandId, remote, new AbortController().signal)
  ).rejects.toMatchObject({ code: 'temporary' });
  expect(write).not.toHaveBeenCalled();
  expect(f.table('sync_capture').get(operation.key)).toEqual(operation);
  const attempt = await dispatchPreparedOutgoing(
    scope.spaceId,
    commandId,
    remote,
    new AbortController().signal
  );
  expect(write).toHaveBeenCalledOnce();
  expect(attempt.objects).toEqual(operation.prepared.retainedObjects);
  expect(io.readOriginal).not.toHaveBeenCalled();
});

it('refuses the final retained-manifest publication when a new native write wins during dispatch', async () => {
  const f = await setup();
  await resolveCatalogConflict(f.args());
  const prepared = await loadPreparedOutgoingOperation(scope.spaceId, commandId);
  if (!prepared) throw new Error('Missing prepared resolution');
  const reached = deferred();
  const release = deferred();
  const write = vi.fn<SyncRemoteStore['write']>();
  const remote: SyncRemoteStore = {
    list: vi.fn(async () => ({ objects: [], prefixes: [], nextCursor: null })),
    stat: vi.fn(async () => {
      reached.resolve();
      await release.promise;
      return { size: 3 };
    }),
    read: vi.fn(async () => {
      throw new Error('Original body requested');
    }),
    write,
  };
  const pending = dispatchPreparedOutgoing(
    scope.spaceId,
    commandId,
    remote,
    new AbortController().signal,
    {
      beforePublish: () => assertConflictResolutionCurrent(prepared),
    }
  );
  const refused = expect(pending).rejects.toMatchObject({ code: 'selection-changed' });
  await reached.promise;
  f.table('sync_capture').set(stateKey, { ...f.state, generation: 5, basis: ['new-local'] });
  release.resolve();
  await refused;
  expect(write).not.toHaveBeenCalled();
  expect(f.table('sync_capture').get(stateKey)).toMatchObject({
    generation: 5,
    basis: ['new-local'],
  });
  expect(io.readOriginal).not.toHaveBeenCalled();
});

it('retains competing decisions from the same heads as explicit competing causal operations', async () => {
  const f = await setup();
  const first = await resolveCatalogConflict(f.args(f.left));
  const second = await resolveCatalogConflict({
    ...f.args(f.right),
    operationId: '10000000-0000-4000-8000-000000000002',
  });
  if (first.phase !== 'prepared' || second.phase !== 'prepared')
    throw new Error('Expected prepared competing decisions');
  const decisions: CatalogAttempt[] = [];
  for (const value of [first, second])
    decisions.push({
      ...(await createSyncAttempt(
        value.prepared.recordText,
        crypto.randomUUID(),
        value.prepared.retainedObjects
      )),
      operationText: value.prepared.recordText,
      operation: await parseSyncOperationText(value.prepared.recordText),
    });
  const graph = catalog([...f.records, ...decisions]);
  expect(graph.roots.get(syncCatalogRootKey('media', rootId))).toMatchObject({
    heads: [first.operationId, second.operationId].sort(),
    conflict: true,
  });
  expect(f.table('sync_capture').get(first.key)).toEqual(first);
  expect(f.table('sync_capture').get(second.key)).toEqual(second);
  expect(f.table('sync_capture').get(stateKey)).toEqual(f.state);
});

it('replays the same decision when a new physical alternative sorts before its original source', async () => {
  const f = await setup();
  const accepted = await resolveCatalogConflict(f.args());
  const physical = await createSyncAttempt(
    f.left.operationText,
    '00000000-0000-4000-8000-000000000001'
  );
  const alternative = {
    ...physical,
    operationText: f.left.operationText,
    operation: f.left.operation,
  };
  const replayed = await resolveCatalogConflict({
    ...f.args(),
    catalog: catalog([...f.records, alternative]),
  });
  expect(replayed).toEqual(accepted);
  expect(replayed.phase === 'prepared' ? replayed.prepared.retainedObjects : []).toEqual(
    accepted.phase === 'prepared' ? accepted.prepared.retainedObjects : []
  );
});
