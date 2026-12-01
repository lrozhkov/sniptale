import { expect, it, vi } from 'vitest';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import * as assetStorage from '../../../composition/persistence/assets';
import { MemoryDirectoryHandle } from '../../../composition/persistence/assets/opfs-store.test-support';
import {
  installPersistenceLockManagerForTests,
  isActivePersistenceMutationTransitionPermit,
  isPersistenceMutationTransitionHeld,
  runWithPersistenceMutationTransition,
  runWithPersistentDataErasureBarrier,
  type PersistenceLockManager,
} from '../../../composition/persistence/infrastructure/mutation-barrier';
import { createArchiveWriter, openArchiveReader } from '../../../composition/archive-transfer';
import { createArchiveMemorySink } from '../../../composition/archive-transfer/test-support';
import { buildMediaHubBackupExportPlanV6, exportMediaHubBackupV6 } from './export';
import { inspectMediaHubBackupV6 } from './inspect';
import type { MediaHubBackupRootInventoryItem } from './contracts';
import { parseBackupRootEnvelope } from './shared-object-envelope';
import { decodeBackupMetadata } from './metadata-transport';
import {
  finalizeSharedBackupSnapshots,
  isBackupSnapshotStorageError,
  prepareSharedBackupExport,
  snapshotBackupRoot,
} from './shared-object-export';
import { readArchiveRootObjectSource } from './object-source.test-support';
import { openArchiveRootObjectSource } from './object-source';
import { digestBackupObject } from './shared-objects';

function roots(): MediaHubBackupRootInventoryItem[] {
  const original = new Blob(['original image'], { type: 'image/png' });
  const service = new Blob(['shared immutable thumbnail'], { type: 'image/png' });
  return ['one', 'two', 'three'].map((id) => ({
    descriptor: {
      rootId: id,
      rootKind: 'media',
      mediaSubtype: 'library-item',
      metadataPath: `_sniptale/metadata/media/${id}.json`,
      objectCount: 2,
      totalBytes: original.size + service.size,
    },
    summary: {
      draftCount: 0,
      recordingCount: 0,
      sourceMetadataCount: 0,
      telemetryCount: 0,
      thumbnailCount: 1,
      webSnapshotCount: 0,
    },
    async load() {
      return {
        metadata: {
          entry: {
            id,
            kind: 'image',
            filename: `${id}.png`,
            originalFilename: `${id}.png`,
            mimeType: 'image/png',
            size: original.size,
            width: 1,
            height: 1,
            duration: null,
            createdAt: 1,
            updatedAt: 1,
            sourceUrl: null,
            sourceTitle: null,
            sourceFavicon: null,
            tags: [],
            source: { kind: 'stored-asset' },
          },
          originalObjectId: `${id}-body`,
          thumbnail: {
            objectId: `${id}-thumbnail`,
            createdAt: 1,
            updatedAt: 1,
            width: 1,
            height: 1,
          },
        },
        objects: [
          {
            blob: original,
            ref: {
              objectId: `${id}-body`,
              filename: `${id}.png`,
              path: `Screenshots/${id}.png`,
              mimeType: original.type,
              size: original.size,
            },
          },
          {
            blob: service,
            ref: {
              objectId: `${id}-thumbnail`,
              filename: 'thumbnail.png',
              path: `_sniptale/assets/${id}-thumbnail/thumbnail.png`,
              mimeType: service.type,
              size: service.size,
            },
          },
        ],
      };
    },
  }));
}

it('hashes lazy sources without retaining the materialized history blobs in the prepared plan', async () => {
  const originals = roots();
  const lazy: MediaHubBackupRootInventoryItem[] = originals.map((root) => ({
    ...root,
    load: async () => {
      const payload = await root.load();
      return {
        ...payload,
        objects: payload.objects.map((object) => ({
          ref: object.ref,
          open: async (signal?: AbortSignal) => openArchiveRootObjectSource(object, signal),
        })),
      };
    },
  }));
  const prepared = await prepareSharedBackupExport(lazy);
  expect(prepared.sharedObjects).toHaveLength(1);
  const sources = prepared.roots.flatMap((root) => root.objects);
  expect(sources.length).toBeGreaterThan(0);
  expect(
    sources.every((object) => object.blob === undefined && typeof object.open === 'function')
  ).toBe(true);
  for (const source of sources)
    expect((await openArchiveRootObjectSource(source)).size).toBe(source.ref.size);
});

it('refuses same-size lazy source replacement after shared-content hashing', async () => {
  const root = roots()[0];
  if (!root) throw new Error('Missing root.');
  const payload = await root.load();
  let changed = false;
  const lazy: MediaHubBackupRootInventoryItem = {
    ...root,
    load: async () => ({
      ...payload,
      objects: payload.objects.map((object) => ({
        ref: object.ref,
        open: async (signal?: AbortSignal) =>
          openArchiveRootObjectSource(
            changed ? { ref: object.ref, blob: new Blob(['x'.repeat(object.ref.size)]) } : object,
            signal
          ),
      })),
    }),
  };
  const prepared = await prepareSharedBackupExport([lazy]);
  changed = true;
  const source = prepared.roots[0]?.objects[0];
  if (!source) throw new Error('Missing lazy source.');
  await expect(digestBackupObject(await openArchiveRootObjectSource(source))).rejects.toThrow(
    'content changed'
  );
});

async function archive(layout: 'library-folders-v2' | 'library-folders-v3' = 'library-folders-v3') {
  const sink = createArchiveMemorySink();
  const plan = buildMediaHubBackupExportPlanV6({
    layout,
    roots: roots(),
    privacy: { includeSourceMetadata: false, includeTelemetry: false, includeWebSnapshots: false },
  });
  await exportMediaHubBackupV6({ plan, sink: sink.sink });
  return sink.blob();
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('Invalid test record.');
  return value;
}

async function mutateArchive(change: (path: string, value: unknown) => unknown): Promise<Blob> {
  const reader = await openArchiveReader(await archive());
  const output = createArchiveMemorySink();
  const writer = createArchiveWriter(output.sink);
  try {
    for (const entry of reader.entries()) {
      const source = reader.entry(entry.path)!;
      if (entry.path.endsWith('.json')) {
        const value: unknown = JSON.parse(await source.text());
        await writer.addText(entry.path, JSON.stringify(change(entry.path, value)));
      } else await writer.addSource(entry.path, source);
    }
    await writer.close();
    return output.blob();
  } finally {
    await reader.close();
  }
}

it('removes service repeats while preserving selected readable files and every local identity', async () => {
  const legacy = await openArchiveReader(await archive('library-folders-v2'));
  const file = await archive();
  const inspection = await inspectMediaHubBackupV6(file);
  const reader = await openArchiveReader(file);
  try {
    expect(legacy.entries().filter((entry) => entry.path.endsWith('/thumbnail.png'))).toHaveLength(
      3
    );
    expect(reader.entries().filter((entry) => entry.path.endsWith('/thumbnail.png'))).toHaveLength(
      1
    );
    expect(reader.entries().filter((entry) => entry.path.startsWith('Screenshots/'))).toHaveLength(
      3
    );
    expect(inspection.manifest.sharedObjects).toHaveLength(1);
    expect(inspection.manifest.totals.objects).toBe(9);
    for (const descriptor of inspection.descriptors) {
      const value: unknown = JSON.parse(await reader.entry(descriptor.metadataPath)!.text());
      const { envelope } = parseBackupRootEnvelope(value, inspection.manifest);
      const decoded = await decodeBackupMetadata(reader, envelope);
      expect(decoded.envelope.objects.map((object) => object.objectId)).toEqual([
        `${descriptor.rootId}-body`,
        `${descriptor.rootId}-thumbnail`,
      ]);
      expect(await reader.entry(`Screenshots/${descriptor.rootId}.png`)!.text()).toBe(
        'original image'
      );
    }
  } finally {
    await Promise.all([reader.close(), legacy.close()]);
  }
});

it.each([
  'digest',
  'size',
  'mime',
  'path',
  'duplicate',
  'unused',
  'legacy-table',
  'future',
] as const)('rejects malformed shared table %s before staging', async (kind) => {
  const file = await mutateArchive((path, value) => {
    if (path !== '_sniptale/manifest.json') return value;
    const manifest = record(value);
    if (!Array.isArray(manifest['sharedObjects'])) throw new Error('Missing test table.');
    const table = manifest['sharedObjects'];
    const row = record(table[0]);
    if (kind === 'digest') row['sha256'] = '0'.repeat(64);
    if (kind === 'size') row['size'] = Number(row['size']) + 1;
    if (kind === 'mime') row['mimeType'] = 'audio/wav';
    if (kind === 'path') row['path'] = '_sniptale/manifest.json';
    if (kind === 'duplicate') table.push({ ...row });
    if (kind === 'unused') table.push({ ...row, id: 'unused', path: 'Screenshots/two.png' });
    if (kind === 'legacy-table') manifest['layout'] = 'library-folders-v2';
    if (kind === 'future') manifest['layout'] = 'library-folders-v8';
    return manifest;
  });
  await expect(inspectMediaHubBackupV6(file)).rejects.toThrow();
});

it.each(['undeclared', 'chain', 'extra-path', 'duplicate-id'] as const)(
  'rejects malformed shared reference %s',
  async (kind) => {
    const file = await mutateArchive((path, value) => {
      if (path !== '_sniptale/metadata/media/two.json') return value;
      const envelope = record(value);
      if (!Array.isArray(envelope['objects'])) throw new Error('Missing test objects.');
      const objects = envelope['objects'];
      const alias = record(objects[1]);
      if (kind === 'undeclared') alias['sharedObjectId'] = 'undeclared';
      if (kind === 'chain') alias['sharedObjectId'] = 'two-thumbnail';
      if (kind === 'extra-path') alias['path'] = 'Screenshots/one.png';
      if (kind === 'duplicate-id') alias['objectId'] = 'two-body';
      return envelope;
    });
    await expect(inspectMediaHubBackupV6(file)).rejects.toThrow();
  }
);

it.each(['bytes', 'mime'] as const)(
  'uses actual %s instead of a previously equal identity',
  async (kind) => {
    const items = roots();
    const item = items[1]!;
    const load = item.load;
    item.load = async () => {
      const payload = await load();
      const service = payload.objects[1]!;
      const original = await readArchiveRootObjectSource(service);
      const blob =
        kind === 'bytes'
          ? new Blob([new Uint8Array(original.size).fill(1)], { type: original.type })
          : new Blob([original], { type: 'image/svg+xml' });
      return {
        ...payload,
        objects: [payload.objects[0]!, { blob, ref: { ...service.ref, mimeType: blob.type } }],
      };
    };
    const prepared = await prepareSharedBackupExport(items);
    expect(prepared.roots[1]!.objects).toHaveLength(2);
    expect(prepared.roots[2]!.objects).toHaveLength(1);
    expect(prepared.sharedObjects).toHaveLength(1);
    expect((await prepareSharedBackupExport(roots())).roots[1]!.objects).toHaveLength(1);
  }
);

it('refuses source-size drift before a shared export can write its manifest', async () => {
  const items = roots();
  const item = items[0]!;
  const load = item.load;
  item.descriptor.totalBytes += 1;
  item.load = async () => {
    const payload = await load();
    return {
      ...payload,
      objects: payload.objects.map((object, index) =>
        index === 1 ? { ...object, ref: { ...object.ref, size: object.ref.size + 1 } } : object
      ),
    };
  };
  await expect(prepareSharedBackupExport(items)).rejects.toThrow('source size changed');
});

it('honours cancellation before shared preparation', async () => {
  const abort = new AbortController();
  abort.abort();
  await expect(prepareSharedBackupExport(roots(), abort.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
});

it('streams via OPFS, discards duplicates and cleans up without masking storage errors', async () => {
  const stored = new Map<string, Blob>();
  let nextId = 0;
  const abortedWriters: string[] = [];
  const discarded: string[] = [];
  let failAppend = false;

  const createWriterSpy = vi
    .spyOn(assetStorage, 'createAssetObjectWriter')
    .mockImplementation(async ({ mimeType }) => {
      const assetId = `temp-snapshot-${++nextId}`;
      const chunks: Blob[] = [];
      return {
        assetId,
        async append(chunk) {
          if (failAppend) throw new DOMException('Quota exceeded', 'QuotaExceededError');
          chunks.push(chunk);
        },
        async finalize() {
          const blob = new Blob(chunks, { type: mimeType });
          stored.set(assetId, blob);
          return {
            ref: {
              assetId,
              createdAt: 1,
              location: { kind: 'opfs' as const, objectKey: `objects/${assetId}` },
              mimeType,
              sha256: null,
              size: blob.size,
            },
          };
        },
        async abort() {
          abortedWriters.push(assetId);
          stored.delete(assetId);
        },
      };
    });
  const readAssetSpy = vi
    .spyOn(assetStorage, 'readAssetFile')
    .mockImplementation(async (ref, filename) => {
      const blob = stored.get(ref.assetId);
      if (!blob) throw new Error(`Missing staged snapshot: ${ref.assetId}`);
      return new File([blob], filename, { type: ref.mimeType });
    });
  const discardSpy = vi
    .spyOn(assetStorage, 'discardPreparedAsset')
    .mockImplementation(async (assetId) => {
      discarded.push(assetId);
      stored.delete(assetId);
    });
  const originalNavigator = globalThis.navigator;
  vi.stubGlobal('navigator', {
    ...originalNavigator,
    storage: { getDirectory: vi.fn() },
    locks: createFifoWebLocksManager(),
  });

  try {
    const items = roots().slice(0, 2);
    const snapped = await Promise.all(items.map((item) => snapshotBackupRoot(item)));
    // 2 roots x 2 objects = 4 OPFS snapshots staged
    expect(stored.size).toBe(4);

    // Finalizing shared objects immediately discards the deduplicated thumbnail snapshot
    const finalized = await finalizeSharedBackupSnapshots(snapped);
    expect(finalized.sharedObjects).toHaveLength(1);
    expect(discarded).toHaveLength(1);
    expect(stored.size).toBe(3);

    // Reading back from OPFS snapshot produces exact verified bytes, then disposes cleanly
    for (const root of finalized.roots) {
      for (const object of root.objects) {
        const stream = await openArchiveRootObjectSource(object);
        expect(await digestBackupObject(stream)).toHaveLength(64);
        await object.dispose();
      }
    }
    expect(stored.size).toBe(0);

    // Mid-stream truncation aborts the active OPFS writer and discards prior objects of that root
    const truncated = roots()[0]!;
    const truncatedPayload = await truncated.load();
    await expect(
      snapshotBackupRoot({
        ...truncated,
        load: async () => ({
          ...truncatedPayload,
          objects: [
            truncatedPayload.objects[0]!,
            {
              ref: truncatedPayload.objects[1]!.ref,
              open: async () => ({
                size: truncatedPayload.objects[1]!.ref.size,
                async pipeTo(sink) {
                  const writer = sink.getWriter();
                  await writer.write(new TextEncoder().encode('short'));
                  await writer.close();
                },
              }),
            },
          ],
        }),
      })
    ).rejects.toThrow('size does not match');
    expect(abortedWriters.length).toBeGreaterThanOrEqual(1);
    expect(stored.size).toBe(0);

    // Local OPFS storage quota failure is classified as a storage failure, never a source omission
    failAppend = true;
    const quotaError = await snapshotBackupRoot(roots()[0]!).catch((error: unknown) => error);
    expect(isBackupSnapshotStorageError(quotaError)).toBe(true);
    expect(stored.size).toBe(0);

    // And exportMediaHubBackupV6 aborts with the unwrapped QuotaExceededError even in partial mode
    const plan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: [roots()[0]!],
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    const onOmittedRoots = vi.fn();
    await expect(
      exportMediaHubBackupV6({
        plan,
        sink: createArchiveMemorySink().sink,
        allowPartialLibraryBackup: true,
        onOmittedRoots,
      })
    ).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(onOmittedRoots).not.toHaveBeenCalled();
    expect(stored.size).toBe(0);
  } finally {
    createWriterSpy.mockRestore();
    readAssetSpy.mockRestore();
    discardSpy.mockRestore();
    vi.unstubAllGlobals();
  }
});

function createFifoWebLocksManager(): PersistenceLockManager & {
  pendingCount(name: string): number;
  activeCount(name: string): number;
} {
  interface Waiter {
    mode: 'exclusive' | 'shared';
    grant: () => void;
  }
  interface LockState {
    activeMode: 'exclusive' | 'shared' | null;
    activeCount: number;
    queue: Waiter[];
  }
  const states = new Map<string, LockState>();
  const getState = (name: string): LockState => {
    let state = states.get(name);
    if (!state) {
      state = { activeMode: null, activeCount: 0, queue: [] };
      states.set(name, state);
    }
    return state;
  };
  const drain = (name: string) => {
    const state = getState(name);
    while (state.queue.length > 0) {
      const head = state.queue[0]!;
      if (head.mode === 'exclusive') {
        if (state.activeCount > 0) break;
        state.queue.shift();
        state.activeMode = 'exclusive';
        state.activeCount = 1;
        head.grant();
        break;
      }
      // W3C Web Locks FIFO: shared request can only be granted if no exclusive is active
      // (and because we process from head, no exclusive is ahead of it in the queue).
      if (state.activeMode === 'exclusive') break;
      state.queue.shift();
      state.activeMode = 'shared';
      state.activeCount += 1;
      head.grant();
    }
    if (state.activeCount === 0 && state.queue.length === 0) states.delete(name);
  };
  return {
    pendingCount(name: string) {
      return states.get(name)?.queue.length ?? 0;
    },
    activeCount(name: string) {
      return states.get(name)?.activeCount ?? 0;
    },
    request<T>(
      name: string,
      options: { mode: 'exclusive' | 'shared'; ifAvailable?: boolean },
      operation: (lock?: unknown) => T | Promise<T>
    ): Promise<T> {
      const state = getState(name);
      const canGrantNow =
        state.queue.length === 0 &&
        (options.mode === 'exclusive' ? state.activeCount === 0 : state.activeMode !== 'exclusive');
      if (options.ifAvailable && !canGrantNow) {
        return Promise.resolve(operation(null));
      }
      const acquire = canGrantNow
        ? (() => {
            state.activeMode = options.mode;
            state.activeCount += 1;
            return Promise.resolve();
          })()
        : new Promise<void>((resolve) => {
            state.queue.push({ mode: options.mode, grant: resolve });
          });
      return acquire.then(async () => {
        try {
          return await operation({ name, mode: options.mode });
        } finally {
          state.activeCount -= 1;
          if (state.activeCount === 0) state.activeMode = null;
          drain(name);
        }
      });
    },
  };
}

it('reuses one transition permit across OPFS writers under queued erasure, cancel and retry', async () => {
  const lockManager = createFifoWebLocksManager();
  const originRoot = new MemoryDirectoryHandle();
  const originalNavigator = globalThis.navigator;
  installPersistenceLockManagerForTests(lockManager);
  vi.stubGlobal('navigator', {
    ...originalNavigator,
    storage: { getDirectory: async () => originRoot as unknown as FileSystemDirectoryHandle },
    locks: lockManager,
  });

  const observedPermits: boolean[] = [];
  const originalCreateWriter = assetStorage.createAssetObjectWriter;
  const writerSpy = vi
    .spyOn(assetStorage, 'createAssetObjectWriter')
    .mockImplementation((input, options) => {
      observedPermits.push(
        isActivePersistenceMutationTransitionPermit(options?.persistenceTransitionPermit)
      );
      return originalCreateWriter(input, options);
    });

  try {
    const events: string[] = [];
    const reachedSecondRoot = Promise.withResolvers<void>();
    const allowSecondRoot = Promise.withResolvers<void>();
    const items = roots().slice(0, 2);
    const second = items[1]!;
    const secondLoad = second.load;
    items[1] = {
      ...second,
      load: async () => {
        events.push('root-2-load');
        reachedSecondRoot.resolve();
        await allowSecondRoot.promise;
        return secondLoad();
      },
    };

    const plan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: items,
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    const sink = createArchiveMemorySink();
    const exporting = exportMediaHubBackupV6({
      plan,
      sink: sink.sink,
      allowPartialLibraryBackup: true,
    });

    await reachedSecondRoot.promise;
    expect(isPersistenceMutationTransitionHeld()).toBe(true);

    // Queue an exclusive privacy-erasure barrier while backup is between root 1 and root 2.
    let erasureRan = false;
    const erasure = runWithPersistentDataErasureBarrier(async () => {
      erasureRan = true;
      events.push('erasure');
    });
    await Promise.resolve();
    expect(erasureRan).toBe(false);

    allowSecondRoot.resolve();

    // If root 2 tries to acquire a new shared transition lock behind queued erasure, it deadlocks.
    const outcome = await Promise.race([
      Promise.all([exporting, erasure]).then(() => 'completed' as const),
      new Promise<'deadlock'>((resolve) => setTimeout(() => resolve('deadlock'), 150)),
    ]);
    expect(outcome).toBe('completed');
    expect(observedPermits.length).toBeGreaterThanOrEqual(4);
    expect(observedPermits.every(Boolean)).toBe(true);
    expect(events).toEqual(['root-2-load', 'erasure']);
    expect(isPersistenceMutationTransitionHeld()).toBe(false);
    expect(await assetStorage.listAssetObjectIds()).toEqual([]);

    // Now prove cancellation while erasure is queued releases transition and allows a clean retry.
    const abort = new AbortController();
    const reachedCancelGate = Promise.withResolvers<void>();
    const cancelItems = roots().slice(0, 2);
    const cancelSecond = cancelItems[1]!;
    const cancelSecondLoad = cancelSecond.load;
    cancelItems[1] = {
      ...cancelSecond,
      load: async (signal) => {
        reachedCancelGate.resolve();
        await new Promise<void>((resolve) => {
          signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        signal?.throwIfAborted();
        return cancelSecondLoad();
      },
    };
    const cancelPlan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: cancelItems,
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    const cancelledExport = exportMediaHubBackupV6({
      plan: cancelPlan,
      sink: createArchiveMemorySink().sink,
      signal: abort.signal,
      allowPartialLibraryBackup: true,
    });
    await reachedCancelGate.promise;
    let postCancelErasureRan = false;
    const postCancelErasure = runWithPersistentDataErasureBarrier(async () => {
      postCancelErasureRan = true;
    });
    abort.abort();
    await expect(cancelledExport).rejects.toMatchObject({ name: 'AbortError' });
    await postCancelErasure;
    expect(postCancelErasureRan).toBe(true);
    expect(isPersistenceMutationTransitionHeld()).toBe(false);
    expect(await assetStorage.listAssetObjectIds()).toEqual([]);

    // Fresh retry succeeds cleanly.
    const retrySink = createArchiveMemorySink();
    const retryPlan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: roots().slice(0, 2),
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    await exportMediaHubBackupV6({
      plan: retryPlan,
      sink: retrySink.sink,
      allowPartialLibraryBackup: true,
    });
    expect((await inspectMediaHubBackupV6(retrySink.blob())).rootKeys).toHaveLength(2);
    expect(await assetStorage.listAssetObjectIds()).toEqual([]);
  } finally {
    writerSpy.mockRestore();
    installPersistenceLockManagerForTests(null);
    vi.unstubAllGlobals();
  }
});

it('retries transient snapshot.dispose() failure and surfaces persistent cleanup faults', async () => {
  const lockManager = createFifoWebLocksManager();
  const originRoot = new MemoryDirectoryHandle();
  const originalNavigator = globalThis.navigator;
  installPersistenceLockManagerForTests(lockManager);
  vi.stubGlobal('navigator', {
    ...originalNavigator,
    storage: { getDirectory: async () => originRoot as unknown as FileSystemDirectoryHandle },
    locks: lockManager,
  });

  try {
    // 1. Direct snapshot.dispose(): transient removeEntry failure leaves bytes; retry removes them.
    const snapped = await snapshotBackupRoot(roots()[0]!);
    const assetRoot = originRoot.entriesByName.get('sniptale-assets') as MemoryDirectoryHandle;
    const objectsDir = assetRoot.entriesByName.get('objects') as MemoryDirectoryHandle;
    let failOnce = true;
    objectsDir.removeEffect = async () => {
      if (failOnce) {
        failOnce = false;
        throw new DOMException('Transient OPFS remove failure', 'InvalidStateError');
      }
    };
    await expect(snapped.snapshots[0]!.dispose()).rejects.toThrow();
    expect(objectsDir.entriesByName.size).toBe(2);
    await snapped.snapshots[0]!.dispose();
    await snapped.snapshots[1]!.dispose();
    expect(objectsDir.entriesByName.size).toBe(0);

    // 2. Transient one-time removeEntry failure during dedup/export heals on final cleanup.
    let transientExportFail = true;
    objectsDir.removeEffect = async () => {
      if (transientExportFail) {
        transientExportFail = false;
        throw new DOMException('Transient dedup remove failure', 'InvalidStateError');
      }
    };
    const transientSink = createArchiveMemorySink();
    await exportMediaHubBackupV6({
      plan: buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v3',
        roots: roots().slice(0, 2),
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      }),
      sink: transientSink.sink,
      allowPartialLibraryBackup: true,
    });
    expect((await inspectMediaHubBackupV6(transientSink.blob())).rootKeys).toHaveLength(2);
    expect(objectsDir.entriesByName.size).toBe(0);

    // 3. Persistent cleanup failure after archive write succeeds: observable error, saved archive intact!
    objectsDir.removeEffect = async () => {
      throw new DOMException('Persistent OPFS remove failure', 'InvalidStateError');
    };
    const savedSink = createArchiveMemorySink();
    const abortSavedSpy = vi.spyOn(savedSink.sink, 'abort');
    await expect(
      exportMediaHubBackupV6({
        plan: buildMediaHubBackupExportPlanV6({
          layout: 'library-folders-v3',
          roots: [roots()[0]!],
          privacy: {
            includeSourceMetadata: false,
            includeTelemetry: false,
            includeWebSnapshots: false,
          },
        }),
        sink: savedSink.sink,
        allowPartialLibraryBackup: true,
      })
    ).rejects.toThrow();
    expect(abortSavedSpy).not.toHaveBeenCalled();
    expect((await inspectMediaHubBackupV6(savedSink.blob())).rootKeys).toEqual([
      'media:library-item:one',
    ]);

    // 4. Persistent cleanup failure on destination failure preserves original cause AND cleanup fault.
    const failingSink = {
      writable: new WritableStream<Uint8Array>({
        write() {
          throw new Error('Disk full');
        },
      }),
      close: vi.fn(async () => undefined),
      abort: vi.fn(async () => undefined),
    };
    const destError = await exportMediaHubBackupV6({
      plan: buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v3',
        roots: [roots()[0]!],
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      }),
      sink: failingSink,
      allowPartialLibraryBackup: true,
    }).catch((error: unknown) => error);
    expect(destError).toBeInstanceOf(AggregateError);
    expect((destError as AggregateError).cause).toBeInstanceOf(Error);
    expect(((destError as AggregateError).cause as Error).message).toBe('Disk full');
    expect((destError as AggregateError).errors.length).toBeGreaterThanOrEqual(2);

    // 5. Persistent cleanup failure on cancellation preserves AbortError cause AND cleanup fault.
    const cancelAbort = new AbortController();
    const cancelItems = roots().slice(0, 2);
    const secondCancel = cancelItems[1]!;
    cancelItems[1] = {
      ...secondCancel,
      load: async () => {
        cancelAbort.abort();
        throw new DOMException('Cancelled.', 'AbortError');
      },
    };
    const cancelError = await exportMediaHubBackupV6({
      plan: buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v3',
        roots: cancelItems,
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      }),
      sink: createArchiveMemorySink().sink,
      signal: cancelAbort.signal,
      allowPartialLibraryBackup: true,
    }).catch((error: unknown) => error);
    expect(cancelError).toBeInstanceOf(AggregateError);
    expect((cancelError as AggregateError).cause).toMatchObject({ name: 'AbortError' });
    expect((cancelError as AggregateError).errors.length).toBeGreaterThanOrEqual(2);
  } finally {
    installPersistenceLockManagerForTests(null);
    vi.unstubAllGlobals();
  }
});

it('aborts before writer.close when cancelled during final OPFS dispose and retries', async () => {
  const lockManager = createFifoWebLocksManager();
  const originRoot = new MemoryDirectoryHandle();
  const originalNavigator = globalThis.navigator;
  installPersistenceLockManagerForTests(lockManager);
  vi.stubGlobal('navigator', {
    ...originalNavigator,
    storage: { getDirectory: async () => originRoot as unknown as FileSystemDirectoryHandle },
    locks: lockManager,
  });

  try {
    const assetRoot = new MemoryDirectoryHandle();
    const objectsDir = new MemoryDirectoryHandle();
    assetRoot.entriesByName.set('objects', objectsDir);
    originRoot.entriesByName.set('sniptale-assets', assetRoot);
    let writingLastObject = false;
    const pausedFinalDispose = Promise.withResolvers<void>();
    const releaseFinalDispose = Promise.withResolvers<void>();
    objectsDir.removeEffect = async () => {
      if (writingLastObject && objectsDir.entriesByName.size === 1) {
        pausedFinalDispose.resolve();
        await releaseFinalDispose.promise;
      }
    };

    const abort = new AbortController();
    const sink = createArchiveMemorySink();
    const closeSpy = vi.spyOn(sink.sink, 'close');
    const abortSpy = vi.spyOn(sink.sink, 'abort');
    const plan = buildMediaHubBackupExportPlanV6({
      layout: 'library-folders-v3',
      roots: [roots()[0]!],
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    });
    const exporting = exportMediaHubBackupV6({
      plan,
      sink: sink.sink,
      signal: abort.signal,
      allowPartialLibraryBackup: true,
      onProgress(progress) {
        if (progress.currentFilename === 'thumbnail.png') writingLastObject = true;
      },
    });

    await pausedFinalDispose.promise;
    abort.abort();
    releaseFinalDispose.resolve();

    await expect(exporting).rejects.toMatchObject({ name: 'AbortError' });
    expect(closeSpy).not.toHaveBeenCalled();
    expect(abortSpy).toHaveBeenCalledOnce();
    expect(objectsDir.entriesByName.size).toBe(0);
    expect(isPersistenceMutationTransitionHeld()).toBe(false);

    objectsDir.removeEffect = async () => undefined;
    const retrySink = createArchiveMemorySink();
    await exportMediaHubBackupV6({
      plan: buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v3',
        roots: [roots()[0]!],
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      }),
      sink: retrySink.sink,
      allowPartialLibraryBackup: true,
    });
    expect((await inspectMediaHubBackupV6(retrySink.blob())).rootKeys).toEqual([
      'media:library-item:one',
    ]);
    expect(objectsDir.entriesByName.size).toBe(0);
  } finally {
    installPersistenceLockManagerForTests(null);
    vi.unstubAllGlobals();
  }
});

it('leaves sink unlocked when transition admission fails and permits clean retry', async () => {
  const fifoLocks = createFifoWebLocksManager();
  let failNextLock = false;
  const lockManager: PersistenceLockManager = {
    request(name, options, operation) {
      if (failNextLock) {
        failNextLock = false;
        return Promise.reject(new Error('Web Locks unavailable'));
      }
      return fifoLocks.request(name, options, operation);
    },
  };
  const originRoot = new MemoryDirectoryHandle();
  const originalNavigator = globalThis.navigator;
  installPersistenceLockManagerForTests(lockManager);
  vi.stubGlobal('navigator', {
    ...originalNavigator,
    storage: { getDirectory: async () => originRoot as unknown as FileSystemDirectoryHandle },
    locks: lockManager,
  });

  try {
    const makePlan = () =>
      buildMediaHubBackupExportPlanV6({
        layout: 'library-folders-v3',
        roots: [roots()[0]!],
        privacy: {
          includeSourceMetadata: false,
          includeTelemetry: false,
          includeWebSnapshots: false,
        },
      });

    // 1. Expired transition permit leaves the unused sink unlocked and undamaged for retry.
    const expiredPermit = await runWithPersistenceMutationTransition((permit) => permit);
    const permitSink = createArchiveMemorySink();
    const permitCloseSpy = vi.spyOn(permitSink.sink, 'close');
    const permitAbortSpy = vi.spyOn(permitSink.sink, 'abort');
    await expect(
      exportMediaHubBackupV6({
        plan: makePlan(),
        sink: permitSink.sink,
        allowPartialLibraryBackup: true,
        persistenceTransitionPermit: expiredPermit,
      })
    ).rejects.toThrow('Persistence transition permit is not active.');
    expect(permitSink.sink.writable.locked).toBe(false);
    expect(permitCloseSpy).not.toHaveBeenCalled();
    expect(permitAbortSpy).not.toHaveBeenCalled();

    await exportMediaHubBackupV6({
      plan: makePlan(),
      sink: permitSink.sink,
      allowPartialLibraryBackup: true,
    });
    expect((await inspectMediaHubBackupV6(permitSink.blob())).rootKeys).toEqual([
      'media:library-item:one',
    ]);

    // 2. Web Locks rejection leaves the unused sink unlocked and undamaged for retry.
    failNextLock = true;
    const lockSink = createArchiveMemorySink();
    const lockCloseSpy = vi.spyOn(lockSink.sink, 'close');
    const lockAbortSpy = vi.spyOn(lockSink.sink, 'abort');
    await expect(
      exportMediaHubBackupV6({
        plan: makePlan(),
        sink: lockSink.sink,
        allowPartialLibraryBackup: true,
      })
    ).rejects.toThrow('Web Locks unavailable');
    expect(lockSink.sink.writable.locked).toBe(false);
    expect(lockCloseSpy).not.toHaveBeenCalled();
    expect(lockAbortSpy).not.toHaveBeenCalled();

    await exportMediaHubBackupV6({
      plan: makePlan(),
      sink: lockSink.sink,
      allowPartialLibraryBackup: true,
    });
    expect((await inspectMediaHubBackupV6(lockSink.blob())).rootKeys).toEqual([
      'media:library-item:one',
    ]);
  } finally {
    installPersistenceLockManagerForTests(null);
    vi.unstubAllGlobals();
  }
});
