import { openSyncFileChannel } from '../../platform/runtime-messaging/sync-product-client';
import type { SyncProductWork } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import type { CatalogOperation } from './catalog-graph';
import type { createSyncDownloadAllowance } from './native-residency';
import { checkedPhysicalCopies } from './physical-copies';
import { parsePortableSyncRoot } from './prepared-root';
import { isUnavailablePhysicalCopy } from './residency-copy';
import { readVerifiedRemoteObjectBlob } from './remote-object-integrity';
import type { SyncRemoteStore } from './remote-store';

type SelectedFile = Extract<SyncProductWork, { kind: 'file-read' }>;

async function selectedObject(operation: CatalogOperation, work: SelectedFile) {
  const { rootId, rootKind } = work.selection;
  if (operation.operation.rootKind !== rootKind || operation.operation.rootId !== rootId)
    throw new Error('Mismatched file identity.');
  const parsed = await parsePortableSyncRoot(
    operation.operation.envelope,
    operation.operation.reviewSourceMediaId
  );
  if (
    (parsed.kind === 'media' || parsed.kind === 'image') &&
    rootKind === 'media' &&
    work.exportId === null &&
    parsed.metadata.savedIndependently !== false &&
    parsed.metadata.entry.lifecycle?.trashedAt === undefined
  ) {
    return parsed.metadata.originalObjectId;
  }
  if (parsed.kind === 'scenario-project' && rootKind === 'scenario-project') {
    const matches = parsed.metadata.exports.filter(
      (entry) => entry.projectId === rootId && entry.id === work.exportId
    );
    const entry = matches[0];
    if (matches.length === 1 && entry?.html && entry.trashState?.trashedAt === undefined)
      return entry.html.objectId;
  }
  throw new Error('Selected file is unavailable.');
}

/** No native project is created for a file preview, a ZIP entry or a historical export. */
export async function sendSelectedLibraryFile(
  remote: SyncRemoteStore,
  operation: CatalogOperation,
  work: SelectedFile,
  allowance: ReturnType<typeof createSyncDownloadAllowance>,
  signal: AbortSignal,
  verifyCurrent: () => Promise<void>
) {
  const id = await selectedObject(operation, work);
  const object = operation.operation.envelope?.objects.find((row) => row.objectId === id);
  const copies = (await checkedPhysicalCopies(operation, signal)).get(id);
  if (!object || !copies || copies.size !== object.size || !copies.keys.size)
    throw new Error('Missing selected object.');
  signal.throwIfAborted();
  allowance.resume(work.usage);
  let blob: Blob | undefined;
  let failure: unknown;
  for (const key of copies.keys) {
    if (failure) {
      allowance.checkObject(object.size);
      await verifyCurrent();
    }
    signal.throwIfAborted();
    allowance.reserveObject(object.size);
    try {
      blob = await readVerifiedRemoteObjectBlob(
        remote,
        key,
        {
          size: object.size,
          maxBytes: object.size,
          mimeType: object.mimeType,
          sha256: copies.sha256,
        },
        signal
      );
      break;
    } catch (error) {
      signal.throwIfAborted();
      if (!isUnavailablePhysicalCopy(error)) throw error;
      failure ??= error;
    }
  }
  if (!blob) throw failure;
  signal.throwIfAborted();
  await verifyCurrent();
  signal.throwIfAborted();
  const channel = openSyncFileChannel(work.channelId);
  try {
    channel.postMessage(blob);
  } finally {
    channel.close();
  }
  return {
    kind: 'file' as const,
    size: object.size,
    digest: copies.sha256,
    usage: allowance.usage(),
  };
}
