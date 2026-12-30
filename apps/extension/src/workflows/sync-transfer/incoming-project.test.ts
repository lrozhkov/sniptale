import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { encodePortableReviewAssetRefs } from '../../composition/persistence/review-workspaces/asset-refs';
import { loadProjectReplicaExport } from '../../composition/persistence/sync-capture/apply-video-project';
import { captureRootKey } from '../../composition/persistence/sync-capture/contracts';
import {
  hydratePreparedVideoProjectReplicaRoot,
  parsePreparedVideoProjectReplicaRoot,
} from '../../composition/persistence/sync-capture/prepared-project';
vi.mock('../../composition/persistence/sync-capture/apply-video-project', () => ({
  loadProjectReplicaExport: vi.fn(async () => null),
}));
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import {
  parsePortableVideoProjectMetadata,
  decodePortableVideoProjectAssetRefs,
} from '../media-hub-backup/v6/root-codecs/projects';
import { parseVideoProjectEntry } from '../../composition/persistence/projects/read-guards';
import { createVideoProjectHistoryChange } from '../../features/video/project/history-change';
import { collectVideoProjectHistorySources } from '../../features/video/project/history-capture';
import type { AssetRef } from '../../composition/persistence/assets';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { projectSyncCatalog, syncCatalogRootKey } from './catalog-graph';
import { scanSyncCatalog } from './catalog';
import { resolveCatalogConflict } from './conflict-resolution';
import { createSyncDownloadAllowance } from './native-residency';
import { dispatchPreparedOutgoing } from './outgoing';
import { SyncRemoteError } from './remote-store';
import {
  authorization,
  createReconciliationFixture,
  scope,
} from '../../composition/persistence/sync-capture/queue-reconciliation.test-support';
import { createSyncAttempt, hashSyncText, parseSyncAttemptText } from './wire-record';
import { prepareCatalogReplica } from './incoming';

import {
  object,
  ref,
  mediaEnvelope,
  projectEnvelope,
  projectWithExportsAttempt,
  attempt,
  fixture,
  resetIncomingTestIO,
} from './incoming.test-support';

const io = vi.hoisted(() => ({
  preparedDatabase: vi.fn(),
  initializeDatabase: vi.fn(),
  active: false,
  reading: false,
  staged: [] as string[],
  discard: vi.fn(),
  read: vi.fn(),
  journal: vi.fn(),
  deletion: vi.fn(),
  stage: vi.fn(),
  predecessor: vi.fn(),
  scenarioPredecessor: vi.fn(),
  releaseReader: vi.fn(),
  resident: vi.fn(),
}));
vi.mock('../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  capturePreparedDatabase: io.preparedDatabase,
  initDB: io.initializeDatabase,
}));
vi.mock('../../composition/persistence/sync-capture/catalog-admission', () => ({
  loadCatalogReplicaResidentCandidates: io.resident,
}));
vi.mock('../../composition/persistence/assets/resource-sessions', () => ({
  runWithAssetResourceRead: async (operation: () => Promise<unknown>) => {
    io.reading = true;
    try {
      return await operation();
    } finally {
      io.reading = false;
      io.releaseReader();
    }
  },
}));
vi.mock('../../composition/persistence/sync-capture/apply-scenario', () => ({
  loadScenarioReplicaPredecessorAssets: io.scenarioPredecessor,
}));
vi.mock('../../composition/persistence/sync-capture/apply-media', () => ({
  loadMediaReplicaPredecessorRef: io.predecessor,
}));
vi.mock('../../composition/persistence/assets', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/assets')>()),
  runWithDurableAssetOperation: async (operation: () => Promise<unknown>) => {
    io.active = true;
    try {
      return await operation();
    } finally {
      io.active = false;
    }
  },
  discardPreparedAsset: io.discard,
  collectPreparedAssetCleanupFailures: async (assetIds: readonly string[]) => {
    const results = await Promise.allSettled(assetIds.map((id) => io.discard(id)));
    return results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : []
    );
  },
  readAssetFile: io.read,
}));
vi.mock('../../composition/persistence/sync-capture/replica-publication', () => ({
  createPreparedReplicaJournal: io.journal,
}));
vi.mock('../../composition/persistence/sync-capture/apply-deletion', () => ({
  applyCatalogDeletionNative: io.deletion,
}));
vi.mock('../media-hub-backup/v6/staging', () => ({ stageRootObjects: io.stage }));
beforeEach(() => {
  vi.clearAllMocks();
  resetIncomingTestIO(io);
  io.resident.mockReset().mockResolvedValue({ refs: [], inlineOriginals: [] });
  vi.mocked(loadProjectReplicaExport).mockResolvedValue(null);
});

it.each(['success', 'journal-refusal', 'malformed-history'])(
  'tracks rebound history through incoming staging and cleanup: %s',
  async (mode) => {
    const f = await fixture(true);
    const envelope = projectEnvelope();
    const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
    const entry = parseVideoProjectEntry({
      ...metadata.entry,
      project: decodePortableVideoProjectAssetRefs(metadata.entry.project),
    });
    if (!entry) throw new Error('Expected project');
    const value =
      mode === 'malformed-history'
        ? 'null'
        : JSON.stringify(
            createVideoProjectHistoryChange({ ...entry.project, name: 'Before' }, entry.project)
          );
    const historyBlob = new Blob([value], { type: 'application/json' });
    metadata.history = {
      version: 1,
      past: [{ objectId: 'history' }],
      future: [],
      sources: collectVideoProjectHistorySources(entry.project),
    };
    envelope.objects.push({
      ...object('history', 'history.json'),
      size: historyBlob.size,
      mimeType: historyBlob.type,
    });
    envelope.descriptor.objectCount++;
    envelope.descriptor.totalBytes += historyBlob.size;
    envelope.metadata = parseRootEnvelope({ ...envelope, metadata }).metadata;
    const selected = await attempt(
      parseRootEnvelope(envelope),
      'history-op',
      6,
      [],
      1,
      new Map([['history', hashSyncText(value)]])
    );
    const media = await attempt(mediaEnvelope().envelope, 'media-op');
    for (const item of selected.objects)
      f.data.set(
        item.remoteKey,
        item.objectId === 'history' ? historyBlob : new Blob([new Uint8Array(3)])
      );
    const files = new Map<string, File>([
      ['borrowed', new File([new Uint8Array(3)], 'original.png', { type: 'image/png' })],
    ]);
    io.read.mockImplementation(async (ref: AssetRef) => {
      const file = files.get(ref.assetId);
      if (!file) throw new Error('Missing staged bytes');
      return file;
    });
    io.stage.mockImplementation(
      async (
        args: Parameters<typeof import('../media-hub-backup/v6/staging').stageRootObjects>[0]
      ) => {
        const staged = [];
        for (const item of args.objects) {
          const parts: ArrayBuffer[] = [];
          await (
            await args.readObject(item)
          ).pipeTo(
            new WritableStream<Uint8Array>({
              write(chunk) {
                parts.push(new Uint8Array(chunk).buffer);
              },
            })
          );
          const assetId = `staged-${item.objectId}`;
          const file = new File(parts, item.filename, { type: item.mimeType });
          expect(args.expectedSha256?.get(item.objectId)).toBe(hashSyncText(await file.text()));
          files.set(assetId, file);
          staged.push({
            objectId: item.objectId,
            ref: {
              assetId,
              createdAt: 1,
              size: file.size,
              mimeType: file.type,
              sha256: null,
              location: { kind: 'opfs' as const, objectKey: `objects/${assetId}` },
            },
          });
        }
        return staged;
      }
    );
    const assets = await import('../../composition/persistence/assets');
    const write = vi
      .spyOn(assets, 'writeBlobToAsset')
      .mockRejectedValue(new Error('Inline history must not stage inverse files.'));
    if (mode === 'journal-refusal') io.journal.mockRejectedValueOnce(new Error('Journal refused'));
    try {
      const pending = prepareCatalogReplica({
        ...f,
        catalog: { ...f.catalog, ...projectSyncCatalog('space', [media, selected]) },
        rootKind: 'video-project',
        rootId: 'project',
        signal: new AbortController().signal,
      });
      if (mode === 'success') {
        const journal = await pending;
        if (journal.payload.kind !== 'video-project') throw new Error('Expected project');
        expect(journal.payload.input.root.history?.refs).toEqual([]);
        expect(journal.payload.input.root.history?.head).toMatchObject({
          version: 2,
          past: [{ value: expect.any(String) }],
        });
        expect(io.discard.mock.calls.flat()).toEqual(['staged-history']);
      } else {
        await expect(pending).rejects.toThrow(
          mode === 'journal-refusal' ? 'Journal refused' : /history/i
        );
        expect(new Set(io.discard.mock.calls.flat())).toEqual(
          new Set(['staged-private', 'staged-history'])
        );
      }
      expect(io.discard).not.toHaveBeenCalledWith('borrowed');
      expect(write).not.toHaveBeenCalled();
    } finally {
      write.mockRestore();
    }
  }
);

it.each([32, 33])(
  'keeps both v1 and v5 heads and restores the selected %s exports through conflict resolution',
  async (count) => {
    const db = createReconciliationFixture();
    io.preparedDatabase.mockReturnValue(db.database);
    io.initializeDatabase.mockResolvedValue(db.database);
    vi.stubGlobal('IDBKeyRange', {
      bound: (lower: string, upper: string) => ({ lower, upper }),
    });
    onTestFinished(() => {
      vi.unstubAllGlobals();
      io.preparedDatabase.mockReset();
      io.initializeDatabase.mockReset();
    });
    const f = await fixture(true);
    const media = await attempt(mediaEnvelope().envelope, 'media-op');
    const legacy = await projectWithExportsAttempt(32, 'legacy', 3);
    const next = await projectWithExportsAttempt(33, 'next', 4);
    const selected = count === 32 ? legacy : next;
    for (const entry of [media, next, legacy]) {
      const record = await createSyncAttempt(entry.operationText, entry.attemptId);
      f.data.set(record.recordKey, new Blob([record.recordText]));
      for (const item of record.objects) f.data.set(item.remoteKey, new Blob([new Uint8Array(3)]));
    }
    // Neither attempt has a complete set. The smaller project also reuses one
    // valid key for a different object with the same filename, digest and size.
    const editing = selected.objects.find((item) => item.objectId === 'private')!;
    const last = selected.objects.find((item) => item.objectId === `export-${count - 1}`)!;
    const fresh = await createSyncAttempt(
      selected.operationText,
      '00000000-0000-0000-0000-000000000005'
    );
    const shared = selected.objects.find((item) => item.objectId === 'export-0')!;
    const alias = selected.objects.find((item) => item.objectId === 'export-1')!;
    const repair = await createSyncAttempt(
      selected.operationText,
      fresh.attemptId,
      selected.objects.map((item, index) => {
        if (count === 32 && item === alias) return { ...item, remoteKey: shared.remoteKey };
        if (item === editing || item === last || (count === 32 && item === shared))
          return fresh.objects[index]!;
        return item;
      })
    );
    const recovered = repair.objects.find((item) => item.objectId === 'private')!;
    f.data.set(repair.recordKey, new Blob([repair.recordText]));
    f.data.set(recovered.remoteKey, f.data.get(editing.remoteKey)!);
    f.data.delete(editing.remoteKey);
    const replaced = repair.objects.find((item) => item.objectId === shared.objectId)!;
    if (count === 32) {
      f.data.set(replaced.remoteKey, f.data.get(shared.remoteKey)!);
      f.data.delete(alias.remoteKey);
    }
    const retained = selected.objects.map((item, index) =>
      item === editing || (count === 32 && (item === shared || item === alias))
        ? repair.objects[index]!
        : item
    );
    const remote = {
      ...f.remote,
      stat: async (key: string) => {
        const body = f.data.get(key);
        if (!body) throw new SyncRemoteError('missing');
        return { size: body.size };
      },
      write: vi.fn(async (key: string, body: Blob) => {
        if (key.startsWith('Files/') || f.data.has(key)) throw new Error('Unexpected file write.');
        f.data.set(key, body);
      }),
      list: async (prefix: string) => ({
        objects: [...f.data]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, body]) => ({ key, size: body.size })),
        prefixes: [],
        nextCursor: null,
      }),
    };
    const signal = new AbortController().signal;
    const catalog = await scanSyncCatalog(remote, scope.spaceId, signal);
    const rootKind = 'video-project';
    const rootId = 'project';
    const rootKey = syncCatalogRootKey(rootKind, rootId);
    const expectedHeads = ['legacy', 'next'];
    expect(catalog.invalid).toEqual([]);
    expect(catalog.roots.get(rootKey)).toMatchObject({
      heads: expectedHeads,
      conflict: true,
      blocked: false,
    });
    expect(catalog.operations.get('legacy')?.operation.version).toBe(1);
    expect(catalog.operations.get('next')?.operation.version).toBe(5);
    const admission = {
      ...f.admission,
      ...scope,
      authorization,
      ...(count === 33
        ? { expectedBasis: ['legacy'], expectedLocalGeneration: 1, expectedWorkspaceRevision: 1 }
        : {}),
    };
    if (count === 33) {
      const nativeKey = captureRootKey(scope.spaceId, rootKind, rootId);
      const key = JSON.stringify(['root-state', nativeKey]);
      db.table('sync_capture').set(key, {
        version: 1,
        kind: 'root-state',
        key,
        createdAt: 1,
        spaceId: scope.spaceId,
        rootKind,
        rootId,
        rootKey: nativeKey,
        generation: 1,
        basis: ['legacy'],
      });
      const local = parsePortableVideoProjectMetadata(legacy.operation.envelope!.metadata);
      vi.mocked(loadProjectReplicaExport).mockImplementation(async ({ exportId }) => {
        const previous = local.projectExports.find(({ entry }) => entry.id === exportId);
        if (!previous) return null;
        const asset = ref(`legacy-${exportId}`);
        return {
          entry: { ...previous.entry, assetId: asset.assetId },
          ref: asset,
          copy: null,
        };
      });
    }
    await expect(
      prepareCatalogReplica({ remote, catalog, rootKind, rootId, admission, signal })
    ).rejects.toThrow('not ready');
    expect(io.stage).not.toHaveBeenCalled();
    expect(io.journal).not.toHaveBeenCalled();
    const operationId = '10000000-0000-4000-8000-000000000001';
    const expectedReads = [
      editing.remoteKey,
      recovered.remoteKey,
      ...(count === 32 ? [shared.remoteKey, alias.remoteKey, replaced.remoteKey] : []),
      last.remoteKey,
    ];
    const decision = await resolveCatalogConflict({
      catalog,
      remote,
      signal,
      downloadAllowance: createSyncDownloadAllowance({
        maxBytes: expectedReads.length * 3,
        maxObjects: expectedReads.length,
      }),
      scope,
      authorization,
      expectedHeads,
      operationId,
      selection: {
        rootKind,
        rootId,
        operationId: selected.operation.operationId,
        sourceDigest: hashSyncText(selected.operationText),
      },
    });
    if (decision.phase !== 'prepared') throw new Error('Expected prepared resolution');
    expect(decision.prepared.retainedObjects).toEqual(retained);
    expect(f.reads.filter((key) => key.startsWith('Files/'))).toEqual(expectedReads);
    f.reads.length = 0;
    const published = await dispatchPreparedOutgoing(scope.spaceId, operationId, remote, signal, {
      catalog,
    });
    expect(published.objects).toEqual(retained);
    expect(remote.write.mock.calls.map(([key]) => key)).toEqual([published.recordKey]);
    const resolved = await scanSyncCatalog(remote, scope.spaceId, signal);
    expect(resolved.invalid).toEqual([]);
    expect(resolved.roots.get(rootKey)).toMatchObject({ heads: [operationId], conflict: false });
    expect(resolved.operations.get(operationId)?.operation).toEqual({
      ...selected.operation,
      kind: 'restore',
      operationId,
      parents: expectedHeads,
    });
    for (const branch of [legacy, next]) {
      const saved = resolved.operations.get(branch.operation.operationId);
      expect(saved?.operationText).toBe(branch.operationText);
      expect(saved?.attempts[0]?.objects).toEqual(branch.objects);
    }
    const journal = await prepareCatalogReplica({
      remote,
      catalog: resolved,
      rootKind,
      rootId,
      admission,
      signal,
    });
    if (journal.payload.kind !== 'video-project') throw new Error('Expected project');
    const staged = parsePreparedVideoProjectReplicaRoot(
      JSON.parse(JSON.stringify(journal.payload.input.root))
    );
    const restored = await hydratePreparedVideoProjectReplicaRoot(staged);
    expect(restored.exports?.map((row) => row.entry.id)).toEqual(
      Array.from({ length: count }, (_, index) => `export-${index}`)
    );
    expect(restored.exports?.filter((row) => row.reuseExisting)).toHaveLength(
      count === 33 ? 32 : 0
    );
    for (const row of restored.exports!) {
      const binding = retained.find((item) => item.objectId === row.entry.id)!;
      expect(row.remote).toEqual({
        key: binding.remoteKey,
        sha256: hashSyncText(await f.data.get(binding.remoteKey)!.text()),
      });
    }
    expect(f.reads.filter((key) => key.startsWith('Files/'))).toEqual([recovered.remoteKey]);

    const other = await fixture(true);
    vi.mocked(loadProjectReplicaExport).mockResolvedValue(null);
    f.reads.length = 0;
    const received = await prepareCatalogReplica({
      remote,
      catalog: await scanSyncCatalog(remote, scope.spaceId, signal),
      rootKind,
      rootId,
      signal,
      admission: { ...other.admission, profileCreatedAt: 2 },
    });
    if (received.payload.kind !== 'video-project') throw new Error('Expected project');
    const imported = await hydratePreparedVideoProjectReplicaRoot(received.payload.input.root);
    expect(imported.exports?.map((row) => row.remote)).toEqual(
      restored.exports?.map((row) => row.remote)
    );
    expect(imported.exports?.every((row) => !row.reuseExisting)).toBe(true);
    expect(f.reads.filter((key) => key.startsWith('Files/'))).toEqual([recovered.remoteKey]);
  }
);

it.each([32, 33])(
  'restores every remote binding for %s saved exports without downloading their bodies',
  async (count) => {
    const f = await fixture(true);
    const selected = await projectWithExportsAttempt(count);
    const media = await attempt(mediaEnvelope().envelope, 'media-op');
    const catalog = { ...f.catalog, ...projectSyncCatalog('space', [media, selected]) };
    const editing = selected.objects.find((item) => item.objectId === 'private')!;
    f.data.set(editing.remoteKey, new Blob([new Uint8Array(3)]));
    const journal = await prepareCatalogReplica({
      ...f,
      catalog,
      rootKind: 'video-project',
      rootId: 'project',
      signal: new AbortController().signal,
    });
    if (journal.payload.kind !== 'video-project') throw new Error('Expected project');
    const staged = parsePreparedVideoProjectReplicaRoot(
      JSON.parse(JSON.stringify(journal.payload.input.root))
    );
    const restored = await hydratePreparedVideoProjectReplicaRoot(staged);
    expect(restored.exports).toHaveLength(count);
    expect(new Set(restored.exports!.map((item) => item.ref.assetId)).size).toBe(count);
    for (const item of restored.exports!) {
      const object = selected.objects.find((object) => object.objectId === item.entry.id)!;
      expect(item.entry.assetId).toBe(item.ref.assetId);
      expect(item.entry.projectId).toBe(restored.entry.id);
      expect(item.remote).toEqual({ key: object.remoteKey, sha256: hashSyncText('\0\0\0') });
      expect(item.ref.sha256).toBe(item.remote.sha256);
    }
    expect(io.staged).toEqual(['private']);
    expect(f.reads).toEqual([editing.remoteKey]);
    if (count === 33) {
      const broken = structuredClone(staged);
      broken.exportParts!.parts.pop();
      await expect(hydratePreparedVideoProjectReplicaRoot(broken)).rejects.toThrow();
      expect(() =>
        parsePreparedVideoProjectReplicaRoot({ ...staged, exports: restored.exports })
      ).toThrow();
      expect(() =>
        parsePreparedVideoProjectReplicaRoot({
          entry: staged.entry,
          assets: staged.assets,
          exports: restored.exports,
        })
      ).toThrow();
    }
  }
);

it('prepares editing bytes and checks borrowed originals without downloading exports', async () => {
  const f = await fixture(true);
  const journal = await prepareCatalogReplica({
    ...f,
    rootKind: 'video-project',
    rootId: 'project',
    signal: new AbortController().signal,
  });
  expect(journal.payload.kind).toBe('video-project');
  if (journal.payload.kind !== 'video-project') throw new Error('Expected project.');
  expect(journal.payload.input.root.exports).toEqual([
    expect.objectContaining({
      entry: expect.objectContaining({ projectId: 'project' }),
      remote: expect.objectContaining({
        key: f.selected.objects.find((item) => item.objectId === 'export')!.remoteKey,
      }),
    }),
  ]);
  expect(io.staged).toEqual(['private']);
  expect(io.read).toHaveBeenCalledOnce();
  expect(f.reads).toEqual([
    f.selected.objects.find((item) => item.objectId === 'private')!.remoteKey,
  ]);
});
it('refuses a saved export from a different lifetime even with matching bytes', async () => {
  const f = await fixture(true);
  const metadata = parsePortableVideoProjectMetadata(f.selected.operation.envelope!.metadata);
  const entry = metadata.projectExports[0]!.entry;
  const retained = {
    entry: { ...entry, assetId: 'previous-export' },
    ref: ref('previous-export'),
    copy: null,
  };
  const args = {
    ...f,
    rootKind: 'video-project' as const,
    rootId: 'project',
    signal: new AbortController().signal,
  };
  const replacement = { ...retained, entry: { ...retained.entry, createdAt: entry.createdAt + 1 } };
  vi.mocked(loadProjectReplicaExport)
    .mockResolvedValueOnce(retained)
    .mockResolvedValue(replacement);
  await expect(prepareCatalogReplica(args)).rejects.toThrow();
  expect(io.journal).not.toHaveBeenCalled();
  expect(io.discard).not.toHaveBeenCalledWith(retained.ref.assetId);
  vi.mocked(loadProjectReplicaExport).mockResolvedValue(retained);
  const journal = await prepareCatalogReplica(args);
  if (journal.payload.kind !== 'video-project') throw new Error('Expected project.');
  expect(journal.payload.input.root.exports![0]).toMatchObject({
    entry: retained.entry,
    ref: retained.ref,
    reuseExisting: true,
  });
});

it.each(['new', 'reused', 'conflicting-codec'] as const)(
  'preserves a parameterized saved export MIME during incoming %s admission',
  async (mode) => {
    const f = await fixture(true);
    const envelope = projectEnvelope();
    const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
    const exported = metadata.projectExports[0]!;
    exported.entry.mimeType = 'video/webm;codecs=vp8';
    exported.entry.filename = 'saved.webm';
    const descriptor = envelope.objects.find((item) => item.objectId === exported.objectId)!;
    descriptor.mimeType = 'video/webm';
    descriptor.filename = 'saved.webm';
    descriptor.path = '_sniptale/assets/export/saved.webm';
    envelope.metadata = JSON.parse(JSON.stringify(metadata));
    const selected = await attempt(parseRootEnvelope(envelope), 'codec-project', 4);
    const media = await attempt(mediaEnvelope().envelope, 'media-op');
    for (const object of selected.objects)
      f.data.set(object.remoteKey, new Blob([new Uint8Array(3)]));
    if (mode !== 'new') {
      const mimeType = mode === 'reused' ? exported.entry.mimeType : 'video/webm;codecs=vp9';
      vi.mocked(loadProjectReplicaExport).mockResolvedValue({
        entry: { ...exported.entry, mimeType, assetId: 'retained-codec-export' },
        ref: { ...ref('retained-codec-export'), mimeType },
        copy: null,
      });
    }
    const args = {
      ...f,
      catalog: { ...f.catalog, ...projectSyncCatalog('space', [media, selected]) },
      rootKind: 'video-project' as const,
      rootId: 'project',
      signal: new AbortController().signal,
    };
    if (mode === 'conflicting-codec') {
      await expect(prepareCatalogReplica(args)).rejects.toThrow();
      expect(io.journal).not.toHaveBeenCalled();
      return;
    }
    const journal = await prepareCatalogReplica(args);
    if (journal.payload.kind !== 'video-project') throw new Error('Expected project.');
    const saved = journal.payload.input.root.exports![0]!;
    expect(saved.entry.mimeType).toBe(exported.entry.mimeType);
    expect(saved.ref.mimeType).toBe(exported.entry.mimeType);
    expect(io.staged).toEqual(['private']);
    expect(f.reads).not.toContain(
      selected.objects.find((item) => item.objectId === 'export')!.remoteKey
    );
  }
);

it.each(['new', 'reused'] as const)(
  'receives a saved WebM export without a MIME declaration during %s admission',
  async (mode) => {
    const f = await fixture(true);
    const envelope = projectEnvelope();
    const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
    const exported = metadata.projectExports[0]!;
    delete exported.entry.mimeType;
    exported.entry.filename = 'legacy.webm';
    const descriptor = envelope.objects.find((item) => item.objectId === exported.objectId)!;
    descriptor.mimeType = 'video/webm';
    descriptor.filename = 'legacy.webm';
    descriptor.path = '_sniptale/assets/export/legacy.webm';
    envelope.metadata = JSON.parse(JSON.stringify(metadata));
    const selected = await attempt(parseRootEnvelope(envelope), 'legacy-project', 4);
    const media = await attempt(mediaEnvelope().envelope, 'media-op');
    for (const object of selected.objects)
      f.data.set(object.remoteKey, new Blob([new Uint8Array(3)]));
    if (mode === 'reused') {
      vi.mocked(loadProjectReplicaExport).mockResolvedValue({
        entry: { ...exported.entry, mimeType: 'video/webm', assetId: 'retained-legacy-export' },
        ref: { ...ref('retained-legacy-export'), mimeType: 'video/webm' },
        copy: null,
      });
    }
    const journal = await prepareCatalogReplica({
      ...f,
      catalog: { ...f.catalog, ...projectSyncCatalog('space', [media, selected]) },
      rootKind: 'video-project',
      rootId: 'project',
      signal: new AbortController().signal,
    });
    if (journal.payload.kind !== 'video-project') throw new Error('Expected project.');
    const saved = journal.payload.input.root.exports![0]!;
    expect(saved.entry.mimeType).toBe('video/webm');
    expect(saved.ref.mimeType).toBe('video/webm');
    if (mode === 'reused') expect(saved.ref.assetId).toBe('retained-legacy-export');
    expect(f.reads).not.toContain(
      selected.objects.find((item) => item.objectId === 'export')!.remoteKey
    );
  }
);

it('stages the project preview and thumbnail closure without downloading saved exports', async () => {
  const f = await fixture(true);
  const envelope = projectEnvelope();
  const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
  metadata.thumbnail = { objectId: 'thumbnail', createdAt: 1, updatedAt: 1, width: 1, height: 1 };
  metadata.presentation = {
    entry: {
      aggregateId: 'project',
      aggregateKind: 'video-project',
      presentationRevision: 0,
      updatedAt: 1,
    },
    thumbnailObjectId: 'presentation-thumbnail',
    previewObjectId: 'preview',
  };
  envelope.metadata = JSON.parse(JSON.stringify(metadata));
  envelope.objects.push(
    object('thumbnail', 'thumbnail.png'),
    object('presentation-thumbnail', 'presentation.png'),
    object('preview', 'preview.png')
  );
  envelope.descriptor.objectCount = envelope.objects.length;
  envelope.descriptor.totalBytes = 15;
  const selected = await attempt(parseRootEnvelope(envelope), 'complete-project', 4);
  const media = await attempt(mediaEnvelope().envelope, 'media-op');
  for (const item of selected.objects) f.data.set(item.remoteKey, new Blob([new Uint8Array(3)]));
  const catalog = { ...f.catalog, ...projectSyncCatalog('space', [media, selected]) };
  const args = {
    ...f,
    catalog,
    rootKind: 'video-project' as const,
    rootId: 'project',
    signal: new AbortController().signal,
  };
  const journal = await prepareCatalogReplica(args);
  if (journal.payload.kind !== 'video-project') throw new Error('Expected project.');
  expect(io.staged).toEqual(['private', 'thumbnail', 'presentation-thumbnail', 'preview']);
  expect(f.reads).not.toContain(
    selected.objects.find((item) => item.objectId === 'export')!.remoteKey
  );
  expect(journal.payload.input.root.thumbnail!.ref.assetId).toBe('staged-thumbnail');
  expect(journal.payload.input.root.presentation!.previewRef!.assetId).toBe('staged-preview');
  io.journal.mockRejectedValueOnce(new Error('Native refusal'));
  await expect(prepareCatalogReplica(args)).rejects.toThrow('Native refusal');
  expect(io.discard.mock.calls).toEqual([
    ['staged-private'],
    ['staged-thumbnail'],
    ['staged-presentation-thumbnail'],
    ['staged-preview'],
  ]);
});
it('refuses missing borrowed bytes before staging or publication', async () => {
  const f = await fixture(true);
  io.read.mockRejectedValue(new Error('Missing local original'));
  await expect(
    prepareCatalogReplica({
      ...f,
      rootKind: 'video-project',
      rootId: 'project',
      signal: new AbortController().signal,
    })
  ).rejects.toThrow();
  expect(io.stage).not.toHaveBeenCalled();
  expect(io.journal).not.toHaveBeenCalled();
  expect(f.reads).toEqual([]);
});
it('cleans new staged files when journal admission refuses and preserves the borrowed original', async () => {
  const f = await fixture(true);
  io.journal.mockRejectedValue(new Error('Native refusal'));
  await expect(
    prepareCatalogReplica({
      ...f,
      rootKind: 'video-project',
      rootId: 'project',
      signal: new AbortController().signal,
    })
  ).rejects.toThrow('Native refusal');
  expect(io.discard.mock.calls).toEqual([['staged-private']]);
});
it('stages a mixed fresh editing and reused export mapping without downloading the export', async () => {
  const f = await fixture(true);
  const fresh = await createSyncAttempt(
    f.selected.operationText,
    '00000000-0000-0000-0000-000000000009'
  );
  const mixed = fresh.objects.map((item) =>
    item.objectId === 'export'
      ? f.selected.objects.find((candidate) => candidate.objectId === item.objectId)!
      : item
  );
  const physical = await createSyncAttempt(f.selected.operationText, fresh.attemptId, mixed);
  const selected = {
    ...(await parseSyncAttemptText(physical.recordText)),
    operationText: f.selected.operationText,
  };
  const media = await attempt(mediaEnvelope().envelope, 'media-op');
  const catalog = {
    ...projectSyncCatalog('space', [media, selected]),
    invalid: [],
    metadataBytes: 0,
    pages: 1,
  };
  const privateKey = mixed.find((item) => item.objectId === 'private')!.remoteKey;
  f.data.set(privateKey, new Blob([new Uint8Array(3)]));
  const journal = await prepareCatalogReplica({
    ...f,
    catalog,
    rootKind: 'video-project',
    rootId: 'project',
    signal: new AbortController().signal,
  });
  expect(f.reads).toEqual([privateKey]);
  expect(io.staged).toEqual(['private']);
  expect(journal.payload.kind).toBe('video-project');
});

it.each([
  'new',
  'new-library-mirror',
  'reused',
  'removed-during-download',
  'created-during-download',
] as const)(
  'retains only the Review closure actually admitted when export reuse is %s',
  async (mode) => {
    let reuse = mode === 'reused' || mode === 'removed-during-download';
    const f = await fixture(true);
    const envelope = projectEnvelope();
    const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
    const exported = metadata.projectExports[0]!;
    exported.entry.mimeType = 'video/webm';
    exported.entry.filename = 'saved.webm';
    const exportObject = envelope.objects.find((item) => item.objectId === 'export')!;
    exportObject.mimeType = 'video/webm';
    exportObject.filename = 'saved.webm';
    exportObject.path = '_sniptale/assets/export/saved.webm';
    const advanced = createQuickEditAdvancedState();
    advanced.background = {
      enabled: false,
      rememberedImage: { assetId: 'project-asset:export-review-image', imageFit: 'cover' },
    };
    exported.videoReview = encodePortableReviewAssetRefs({
      workspace: {
        aggregateId: 'export:export',
        formatVersion: 1,
        revision: 1,
        cursor: 0,
        history: [],
        advanced,
        source: { duration: 2, width: 640, height: 360, size: 3, mimeType: 'video/webm' },
        createdAt: 1,
        updatedAt: 1,
      },
      draft: null,
    });
    metadata.projectAssets.push({
      entry: { id: 'export-review-image', mimeType: 'image/png', size: 3, createdAt: 1 },
      filename: 'export-review.png',
      objectId: 'export-review-image',
      ...(mode === 'new-library-mirror'
        ? { libraryMediaId: 'project-asset:export-review-image' }
        : { publishToLibrary: false }),
    });
    envelope.objects.push(object('export-review-image', 'export-review.png'));
    envelope.metadata = JSON.parse(JSON.stringify(metadata));
    envelope.descriptor.objectCount = 3;
    envelope.descriptor.totalBytes = 9;
    const selected = await attempt(parseRootEnvelope(envelope), 'project-op', 2);
    const media = await attempt(mediaEnvelope().envelope, 'media-op');
    const catalog = {
      ...projectSyncCatalog('space', [media, selected]),
      invalid: [],
      metadataBytes: 0,
      pages: 1,
    };
    for (const item of selected.objects) f.data.set(item.remoteKey, new Blob([new Uint8Array(3)]));
    const retained = {
      entry: { ...exported.entry, assetId: 'existing-export-body' },
      ref: { ...ref('existing-export-body'), mimeType: 'video/webm' },
      copy: null,
    };
    if (reuse) vi.mocked(loadProjectReplicaExport).mockResolvedValue(retained);
    const prepare = () =>
      prepareCatalogReplica({
        ...f,
        catalog,
        rootKind: 'video-project',
        rootId: 'project',
        signal: new AbortController().signal,
      });
    if (mode === 'removed-during-download' || mode === 'created-during-download') {
      vi.mocked(loadProjectReplicaExport)
        .mockResolvedValueOnce(reuse ? retained : null)
        .mockResolvedValue(reuse ? null : retained);
      await expect(prepare()).rejects.toThrow('not ready');
      expect(io.discard.mock.calls.map(([id]) => id)).toEqual(
        reuse ? ['staged-private'] : ['staged-private', 'staged-export-review-image']
      );
      expect(io.journal).not.toHaveBeenCalled();
      io.staged.length = 0;
      f.reads.length = 0;
      reuse = !reuse;
    }
    const journal = await prepare();
    if (journal.payload.kind !== 'video-project') throw new Error('Expected project.');
    expect(io.staged).toEqual(reuse ? ['private'] : ['private', 'export-review-image']);
    if (mode === 'new-library-mirror') {
      const resource = journal.payload.input.root.assets.find(
        (asset) => asset.ref.assetId === 'staged-export-review-image'
      );
      expect(resource).toMatchObject({ publishToLibrary: false });
      expect(resource?.entry.id).not.toBe('export-review-image');
      expect(resource?.reusePublished).toBeUndefined();
      expect(journal.payload.input.dependencies.map((item) => item.entry.id)).toEqual([
        'project-asset:source',
      ]);
    } else
      expect(journal.payload.input.root.assets.map((asset) => asset.entry.id)).toEqual(
        reuse ? ['private'] : ['private', 'export-review-image']
      );
    const admittedExport = journal.payload.input.root.exports![0]!;
    expect(admittedExport.reuseExisting).toBe(reuse ? true : undefined);
    expect(Boolean(admittedExport.videoReview)).toBe(!reuse);
    expect(f.reads).not.toContain(
      selected.objects.find((item) => item.objectId === 'export')!.remoteKey
    );
  }
);

it('applies a resident Montage successor with private assets and changed previews without binary GETs', async () => {
  const f = await fixture(true);
  const envelope = projectEnvelope();
  const metadata = parsePortableVideoProjectMetadata(envelope.metadata);
  metadata.thumbnail = { objectId: 'thumbnail', createdAt: 1, updatedAt: 1, width: 1, height: 1 };
  metadata.presentation = {
    entry: {
      aggregateId: 'project',
      aggregateKind: 'video-project',
      presentationRevision: 0,
      updatedAt: 1,
    },
    thumbnailObjectId: 'thumbnail',
    previewObjectId: 'preview',
  };
  envelope.metadata = JSON.parse(JSON.stringify(metadata));
  envelope.objects.push(object('thumbnail', 'thumbnail.png'), object('preview', 'preview.png'));
  envelope.descriptor.objectCount = envelope.objects.length;
  envelope.descriptor.totalBytes = 12;
  const selected = await attempt(parseRootEnvelope(envelope), 'project-op', 4);
  const media = await attempt(mediaEnvelope().envelope, 'media-op');
  const retained = { ...ref('retained-private'), sha256: null };
  io.resident.mockResolvedValue({ refs: [retained], inlineOriginals: [] });
  const result = await prepareCatalogReplica({
    ...f,
    catalog: { ...f.catalog, ...projectSyncCatalog('space', [media, selected]) },
    admission: {
      ...f.admission,
      authorization: { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 },
      expectedLocalGeneration: 1,
      expectedBasis: ['project-op'],
    },
    rootKind: 'video-project',
    rootId: 'project',
    binaryAdmission: 'resident',
    signal: new AbortController().signal,
  });
  expect(result.payload.kind).toBe('video-project');
  if (result.payload.kind !== 'video-project') throw new Error('Expected project.');
  expect(result.payload.input.root.assets[0]?.ref).toEqual(retained);
  expect(result.payload.input.root.thumbnail).toBeUndefined();
  expect(result.payload.input.root.presentation).toBeUndefined();
  expect(result.payload.input.sourceDigest).toBe(hashSyncText(selected.operationText));
  expect(result.payload.input.root.exports).toHaveLength(1);
  expect(f.reads).toEqual([]);
  expect(io.staged).toEqual([]);
});
