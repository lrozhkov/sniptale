import { initDB } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/core';
import { collectOrphanAssetObjectsDuringIdle } from '../../../../apps/extension/src/composition/persistence/asset-publication-recovery/audit';
import {
  listAssetObjectIds,
  prepareAssetReadyClaimIndex,
} from '../../../../apps/extension/src/composition/persistence/assets/opfs-store';

/** Real IndexedDB, OPFS and Web Locks; no retention/storage adapter substitutions. */
export async function probe() {
  const db = await initDB();
  const root = await navigator.storage.getDirectory();
  const assets = await root.getDirectoryHandle('sniptale-assets', { create: true });
  const objects = await assets.getDirectoryHandle('objects', { create: true });
  const write = async (id: string) => {
    const file = await objects.getFileHandle(id, { create: true });
    const sink = await file.createWritable();
    await sink.write('data');
    await sink.close();
  };
  await write('retained');
  await db.put('asset_refs', {
    assetId: 'retained',
    createdAt: 1,
    location: { kind: 'opfs', objectKey: 'objects/retained' },
    mimeType: 'video/webm',
    sha256: null,
    size: 4,
  });
  await db.put('asset_owners', {
    assetId: 'retained',
    ownerId: 'recording-0',
    ownerKind: 'recording',
    role: 'body',
  });
  const tx = db.transaction('recordings', 'readwrite');
  for (let i = 0; i < 1000; i++)
    await tx.store.put({
      id: `recording-${i}`,
      assetId: 'retained',
      createdAt: 1,
      filename: 'recording.webm',
      mimeType: 'video/webm',
      size: 4,
    });
  await tx.done;
  await prepareAssetReadyClaimIndex();
  const original = IDBObjectStore.prototype.getAll;
  const getDirectoryHandle = FileSystemDirectoryHandle.prototype.getDirectoryHandle;
  let reads = 0;
  let writingReads = 0;
  let readyReads = 0;
  IDBObjectStore.prototype.getAll = function (query, count) {
    reads++;
    return original.call(this, query, count);
  };
  FileSystemDirectoryHandle.prototype.getDirectoryHandle = function (name, options) {
    if (name === 'writing') writingReads++;
    if (name === 'ready') readyReads++;
    return getDirectoryHandle.call(this, name, options);
  };
  try {
    await collectOrphanAssetObjectsDuringIdle(new AbortController().signal);
    const idle = { fullStoreReads: reads, writingReads, readyReads };
    for (let i = 0; i < 12; i++) await write(`orphan-${i}`);
    await collectOrphanAssetObjectsDuringIdle(new AbortController().signal);
    const batchFullStoreReads = reads - idle.fullStoreReads;
    const remaining = await listAssetObjectIds();
    const intents = await db.count('asset_operations');
    return { idle, batchFullStoreReads, remaining, intents };
  } finally {
    IDBObjectStore.prototype.getAll = original;
    FileSystemDirectoryHandle.prototype.getDirectoryHandle = getDirectoryHandle;
  }
}
