import { FolderError } from '../../features/media-hub/folders/model';
import {
  commitFolderExchange,
  markFolderExchangeIncomplete,
  prepareFolderExchange,
  verifyFolderPublication,
  type FolderExchange,
} from '../../composition/persistence/library-folders/exchange';
import { editKey } from '../../composition/persistence/library-folders/lifecycle';
import type { FolderQueueTarget } from '../../composition/persistence/sync-capture/folder-queue';
import {
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_MANIFEST_BYTES,
  MAX_CATALOG_METADATA_BYTES,
} from '../../composition/persistence/sync-catalog/limits';
import type { ScannedCatalog } from './catalog-history';
import {
  checkedEdit,
  encodeFolderChanges,
  folderHeads,
  parseFolderBatch,
  type FolderVersion,
} from './folder-batches';
import { folderMaterial, mergeFolderHeads } from './folder-merge';
import { readVerifiedRemoteObjectBlob } from './remote-object-integrity';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import { hashSyncText } from './wire-record';

type Request = FolderQueueTarget & {
  remote: SyncRemoteStore;
  catalog: ScannedCatalog;
  signal: AbortSignal;
  publish: boolean;
  bypassCache: boolean;
  verifyCurrent: (admitted: SyncRemoteStore) => Promise<void>;
};

function collection(spaceId: string) {
  return '.sniptale/' + hashSyncText(spaceId) + '/folders-v1/';
}

function checkBudget(files: Map<string, number>) {
  if (files.size > MAX_CATALOG_HISTORY_ENTRIES) throw new FolderError('limit');
  let budget = 0;
  for (const size of files.values()) {
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_CATALOG_MANIFEST_BYTES)
      throw new FolderError('limit');
    budget += Math.max(512, size + 160);
    if (budget > MAX_CATALOG_METADATA_BYTES) throw new FolderError('limit');
  }
}

async function list({ scope, remote, signal }: Request) {
  const prefix = collection(scope.spaceId);
  const files = new Map<string, number>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    signal.throwIfAborted();
    let page;
    try {
      page = await remote.list(prefix, { signal, ...(cursor ? { cursor } : {}) });
    } catch (error) {
      if (!cursor && error instanceof SyncRemoteError && error.code === 'missing') return files;
      throw error;
    }
    if (page.prefixes.length || page.objects.length > MAX_CATALOG_HISTORY_ENTRIES)
      throw new FolderError('unavailable');
    for (const { key, size } of page.objects) {
      const file = key.slice(prefix.length);
      const hash = file.slice(0, 64);
      if (!key.startsWith(prefix) || !/^[a-f0-9]{64}\.json$/u.test(file) || files.has(hash))
        throw new FolderError('unavailable');
      files.set(hash, size);
    }
    checkBudget(files);
    if (page.nextCursor === null) return files;
    if (!page.nextCursor || cursors.has(page.nextCursor) || cursors.size >= 1024)
      throw new FolderError('limit');
    cursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }
}

function freezeChanges(request: Request): Parameters<typeof prepareFolderExchange>[2] {
  const { spaceId } = request.scope;
  return (records, dirty, enrolled) => {
    const known = folderHeads(
      [...records].map(([key, text]) => parseFolderBatch(spaceId, text, key))
    );
    const changes: FolderVersion[] = [];
    const receipts = [];
    for (const { key, revision, edit, basis, parents, anchor } of dirty) {
      let material = null;
      if (edit.type === 'placement' && edit.value) {
        if (!enrolled) continue;
        material = folderMaterial(request.catalog, edit.item, basis, anchor);
        if (!material) continue;
      }
      const predecessors = parents ?? [...(known.get(editKey(edit))?.keys() ?? [])].sort();
      changes.push({ edit, parents: predecessors, material });
      receipts.push({ key, revision });
    }
    if (!changes.length) return null;
    return {
      key: 'sending',
      kind: 'sending',
      spaceId,
      bodies: encodeFolderChanges(spaceId, changes),
      receipts,
    };
  };
}

async function readRecord(request: Request, hash: string, size: number) {
  const key = collection(request.scope.spaceId) + hash + '.json';
  const blob = await readVerifiedRemoteObjectBlob(
    request.remote,
    key,
    {
      size,
      sha256: hash,
      mimeType: 'application/json',
      maxBytes: MAX_CATALOG_MANIFEST_BYTES,
    },
    request.signal
  );
  return new TextDecoder('utf-8', { fatal: true }).decode(await blob.arrayBuffer());
}

async function exchangeRecords(request: Request, exchange: FolderExchange) {
  const { signal, scope, remote } = request;
  const files = await list(request);
  const records = new Map<string, string>();
  for (const [hash, body] of exchange.records) {
    if (files.get(hash) !== new Blob([body]).size) throw new FolderError('unavailable');
    if (!request.bypassCache) records.set(hash, body);
  }
  for (const [hash, size] of files) {
    if (!records.has(hash)) records.set(hash, await readRecord(request, hash, size));
  }
  // Validate all remote records before writing anything. A stale listing cannot erase known history.
  const batches = [...records].map(([hash, body]) => parseFolderBatch(scope.spaceId, body, hash));
  folderHeads(batches);
  const additions = (exchange.attempt?.bodies ?? []).map((body) =>
    parseFolderBatch(scope.spaceId, body)
  );
  const sent = new Map<string, string>();
  for (const batch of additions) {
    files.set(batch.digest, new Blob([batch.body]).size);
    for (const change of batch.changes) {
      const key = editKey(change.edit);
      if (sent.has(key)) throw new FolderError('unavailable');
      sent.set(key, batch.digest);
    }
  }
  if (
    exchange.attempt &&
    (sent.size !== exchange.attempt.receipts.length ||
      exchange.attempt.receipts.some(({ key }) => !sent.has(key.slice('dirty:'.length))))
  )
    throw new FolderError('unavailable');
  checkBudget(files);
  for (const batch of additions) {
    if (records.has(batch.digest)) continue;
    await request.verifyCurrent(remote);
    await verifyFolderPublication(request, exchange);
    signal.throwIfAborted();
    const key = collection(scope.spaceId) + batch.digest + '.json';
    const body = new Blob([batch.body], { type: 'application/json' });
    await remote.write(key, body, signal);
    const received = await readRecord(request, batch.digest, body.size);
    if (received !== batch.body) throw new FolderError('unavailable');
    records.set(batch.digest, received);
    batches.push(batch);
  }
  const confirmed = await list(request);
  if (files.size !== confirmed.size) throw new FolderError('stale');
  for (const [key, size] of files) if (confirmed.get(key) !== size) throw new FolderError('stale');
  const heads = folderHeads(batches);
  const concurrentBases = new Map<string, string[]>();
  if (batches.length > exchange.records.size) {
    const previous = folderHeads(batches.filter(({ digest }) => exchange.records.has(digest)));
    for (const [key, choices] of heads) {
      if (![...choices.keys()].some((digest) => !exchange.records.has(digest))) continue;
      const published = sent.get(key);
      concurrentBases.set(
        key,
        published ? [published] : [...(previous.get(key)?.keys() ?? [])].sort()
      );
    }
  }
  await request.verifyCurrent(remote);
  signal.throwIfAborted();
  return commitFolderExchange(
    request,
    exchange,
    records,
    (current, pending) => mergeFolderHeads(request.catalog, heads, current, pending),
    concurrentBases
  );
}

/** The existing automatic pass drains the outbox. Catalog reads never initiate a publication. */
export async function syncFolderCatalog(request: Request) {
  const exchange = await prepareFolderExchange(
    request,
    checkedEdit,
    freezeChanges(request),
    request.publish
  );
  if (!exchange) return null;
  try {
    const remote =
      request.remote.withRequestCheck?.(() => verifyFolderPublication(request, exchange)) ??
      request.remote;
    return await exchangeRecords({ ...request, remote }, exchange);
  } catch (error) {
    if (!request.signal.aborted)
      await markFolderExchangeIncomplete(request, exchange.token).catch(() => undefined);
    throw error;
  }
}
