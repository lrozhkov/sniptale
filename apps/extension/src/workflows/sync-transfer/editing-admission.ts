import { digestBackupObject } from '../media-hub-backup/v6/shared-objects';
import type { FolderTarget } from '../../features/media-hub/folders/model';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import { getMediaAssetBlob } from '../../composition/persistence/media-library/index.library.ts';
import { createLogger } from '@sniptale/platform/observability/logger';
import { readStoredImageWorkspace } from '../../composition/persistence/image-workspaces/read';
import { touchNativeCacheRoot } from './native-cache';
import {
  createSyncProductClient,
  openSyncFileChannel,
} from '../../platform/runtime-messaging/sync-product-client';
import type { SyncNativeEditingRoot } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import {
  createSyncDownloadAllowance,
  isNativeEditingRootReady,
  needsNativeEditingPreparation,
  isNativeScenarioExportReady,
  inspectSelectedScenarioExport,
} from './native-residency';

const logger = createLogger({ namespace: 'SyncEditingAdmission' });
async function used(root: SyncNativeEditingRoot): Promise<void> {
  try {
    await touchNativeCacheRoot(root);
  } catch {
    logger.warn('sync-cache-usage-deferred');
  }
}

async function withPreparationCancellation<T>(
  client: Pick<ReturnType<typeof createSyncProductClient>, 'cancel'>,
  requestId: string,
  signal: AbortSignal | undefined,
  diagnostic: 'backup-preparation-cancel-deferred' | 'scenario-html-preparation-cancel-deferred',
  operation: () => Promise<T>
): Promise<T> {
  const cancel = () => {
    void client.cancel(requestId).catch(() => logger.warn(diagnostic));
  };
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  try {
    return await operation();
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/** The caller retains its existing reader lease through preparation and editor use. */
export async function ensureNativeEditingRootAvailable(
  target: SyncNativeEditingRoot,
  options?: { fromPicker?: boolean }
): Promise<void> {
  // Image editor links identify the aggregate by ID. Older links and unopened projects may name original media.
  const root =
    !options?.fromPicker &&
    target.rootKind === 'media' &&
    (await readStoredImageWorkspace(target.rootId))?.sourceMediaId
      ? { rootKind: 'image-project' as const, rootId: target.rootId }
      : target;
  if (!(await needsNativeEditingPreparation(root))) {
    await used(root);
    return;
  }
  const client = createSyncProductClient();
  const accepted =
    options?.fromPicker && (root.rootKind === 'media' || root.rootKind === 'video-review')
      ? await client.prepareNative(root, true)
      : await client.prepareNative(root);
  if (accepted.kind !== 'accepted') throw new Error('Native resource preparation refused.');
  const result = await client.waitForOperation(accepted.requestId);
  if (
    result.job?.state !== 'ready' ||
    result.completion?.kind !== 'native' ||
    result.completion.root.rootKind !== root.rootKind ||
    result.completion.root.rootId !== root.rootId ||
    !(await isNativeEditingRootReady(root))
  )
    throw new Error('Native editing resources are unavailable.');
  await used(root);
}

/** Archive callers retain their existing reader through preparation and final archive write. */
export async function ensureNativeBackupRootAvailable(
  root: SyncNativeEditingRoot,
  signal?: AbortSignal
): Promise<void> {
  return ensureNativeBackupResources(root, 'backup', signal);
}

/** One file selection shares its download allowance. The caller retains the reader through delivery. */
export function createMediaOriginalReader(
  signal: AbortSignal,
  allowance = createSyncDownloadAllowance()
) {
  return async (mediaId: string): Promise<Blob | undefined> => {
    signal.throwIfAborted();
    let localFailure: unknown;
    const local = await getMediaAssetBlob(mediaId).catch((error: unknown) => {
      // Missing OPFS bodies can throw. The native owner must confirm an unloaded copy before IPC.
      localFailure = error;
      return undefined;
    });
    signal.throwIfAborted();
    if (local) return local;
    try {
      await ensureNativeBackupResources({ rootKind: 'media', rootId: mediaId }, allowance, signal);
      signal.throwIfAborted();
      const restored = await getMediaAssetBlob(mediaId);
      signal.throwIfAborted();
      if (!restored && localFailure) throw localFailure;
      return restored;
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    }
  };
}

async function ensureNativeBackupResources(
  root: SyncNativeEditingRoot,
  request: 'backup' | 'cache' | ReturnType<typeof createSyncDownloadAllowance>,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted();
  const purpose = typeof request === 'string' ? request : 'original';
  const allowance = typeof request === 'string' ? undefined : request;
  const missing = allowance
    ? await needsNativeEditingPreparation(root, purpose, allowance)
    : await needsNativeEditingPreparation(root, purpose);
  if (!missing) return;
  signal?.throwIfAborted();
  const client = createSyncProductClient();
  const accepted = allowance
    ? await client.prepareMediaOriginal(root.rootId, allowance.usage())
    : purpose === 'backup' && root.rootKind === 'video-project'
      ? await client.prepareNativeBackup(root, true)
      : await client.prepareNativeBackup(root);
  if (accepted.kind !== 'accepted') throw new Error('Native backup preparation refused.');
  await withPreparationCancellation(
    client,
    accepted.requestId,
    signal,
    'backup-preparation-cancel-deferred',
    async () => {
      // Keep the reader until the executor settles, even when cancellation is refused.
      const result = await client.waitForOperation(accepted.requestId);
      signal?.throwIfAborted();
      if (
        result.job?.state !== 'ready' ||
        result.completion?.kind !== 'native' ||
        result.completion.root.rootKind !== root.rootKind ||
        result.completion.root.rootId !== root.rootId ||
        !!result.completion.originalUsage !== !!allowance
      )
        throw new Error('Native backup resources are unavailable.');
      if (allowance && result.completion.originalUsage)
        allowance.resume(result.completion.originalUsage);
      if (!(await isNativeEditingRootReady(root, purpose)))
        throw new Error('Native backup resources are unavailable.');
    }
  );
}

/** Saved HTML is an explicit artifact action, not an editor or whole-project backup preparation. */
export async function ensureScenarioHtmlArtifactAvailable(
  target: { projectId: string; exportId: string },
  signal?: AbortSignal,
  allowance?: ReturnType<typeof createSyncDownloadAllowance>
): Promise<void> {
  const selected = { ...target };
  signal?.throwIfAborted();
  const ready = await isNativeScenarioExportReady(selected);
  signal?.throwIfAborted();
  if (ready) return;
  const client = createSyncProductClient();
  const accepted = await client.prepareScenarioExport({
    ...selected,
    ...(allowance ? { originalUsage: allowance.usage() } : {}),
  });
  if (accepted.kind !== 'accepted') throw new Error('Saved Scenario HTML preparation refused.');
  await withPreparationCancellation(
    client,
    accepted.requestId,
    signal,
    'scenario-html-preparation-cancel-deferred',
    async () => {
      const result = await client.waitForOperation(accepted.requestId);
      signal?.throwIfAborted();
      if (
        result.job?.state !== 'ready' ||
        result.completion?.kind !== 'scenario-export' ||
        result.completion.projectId !== selected.projectId ||
        result.completion.exportId !== selected.exportId ||
        !!result.completion.originalUsage !== !!allowance
      )
        throw new Error('Saved Scenario HTML is unavailable.');
      if (allowance && result.completion.originalUsage)
        allowance.resume(result.completion.originalUsage);
      if (!(await isNativeScenarioExportReady(selected)))
        throw new Error('Saved Scenario HTML is unavailable.');
      signal?.throwIfAborted();
    }
  );
}

/** Keep native publication inputs available until the existing writer settles. */
export async function runWithNativePublicationResources<T>(
  roots: readonly SyncNativeEditingRoot[],
  operation: () => Promise<T>
): Promise<T> {
  return runWithAssetResourceRead(async () => {
    const prepared = new Set<string>();
    for (const root of roots) {
      const key = JSON.stringify([root.rootKind, root.rootId]);
      if (prepared.has(key)) continue;
      // Publication needs the current resources and retained exports.
      await ensureNativeBackupResources(root, 'cache');
      prepared.add(key);
    }
    return operation();
  });
}

/** One extension-origin handoff per selection. Only a checked terminal receipt authorizes use. */
async function readSelectedFile(
  target: FolderTarget,
  allowance: ReturnType<typeof createSyncDownloadAllowance>,
  signal: AbortSignal
): Promise<Blob> {
  const { remote: selection } = target;
  if (
    !selection ||
    (target.kind !== 'media' && target.kind !== 'scenario-export') ||
    (target.kind === 'media' &&
      (selection.rootKind !== 'media' || target.id !== selection.rootId)) ||
    (target.kind === 'scenario-export' &&
      (selection.rootKind !== 'scenario-project' || selection.rootId !== target.projectId))
  )
    throw new Error('Invalid selected file.');
  const client = createSyncProductClient();
  const channelId = crypto.randomUUID();
  const channel = openSyncFileChannel(channelId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  try {
    let unavailable: () => void = () => undefined;
    const delivery = new Promise<Blob | null>((resolve) => {
      channel.onmessage = ({ data }: MessageEvent<unknown>) =>
        resolve(data instanceof Blob ? data : null);
      unavailable = () => resolve(null);
      channel.onmessageerror = unavailable;
    });
    const usage = allowance.usage();
    const accepted = await client.readSelectedFile({
      channelId,
      selection,
      usage,
      exportId: target.kind === 'scenario-export' ? target.id : null,
    });
    if (accepted.kind !== 'accepted') throw new Error('Selected file preparation refused.');
    stop = () => {
      unavailable();
      void client
        .cancel(accepted.requestId)
        .catch(() => logger.warn('library-file-cancel-deferred'));
    };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    const result = await client.waitForOperation(accepted.requestId, signal);
    signal.throwIfAborted();
    const receipt = result.completion;
    if (
      result.job?.state !== 'ready' ||
      receipt?.kind !== 'file' ||
      receipt.usage.objects <= usage.objects ||
      receipt.usage.bytes - usage.bytes !== (receipt.usage.objects - usage.objects) * receipt.size
    )
      throw new Error('Selected file preparation failed.');
    allowance.resume(receipt.usage);
    // The data event and the executor notification are delivered on independent browser queues.
    timer = setTimeout(unavailable, 5000);
    const blob = await delivery;
    signal.throwIfAborted();
    if (
      !blob ||
      blob.size !== receipt.size ||
      receipt.digest !==
        (await digestBackupObject(
          {
            size: blob.size,
            pipeTo: (sink) => blob.stream().pipeTo(sink, { signal }),
          },
          signal
        ))
    )
      throw new Error('Selected file is unavailable.');
    signal.throwIfAborted();
    return blob;
  } finally {
    clearTimeout(timer);
    if (stop) signal.removeEventListener('abort', stop);
    channel.close();
  }
}

export function createLibraryFileReader(signal: AbortSignal) {
  const allowance = createSyncDownloadAllowance();
  const media = createMediaOriginalReader(signal, allowance);
  return async (target: FolderTarget): Promise<Blob | undefined> => {
    signal.throwIfAborted();
    if (target.remote) return readSelectedFile(target, allowance, signal);
    if (target.kind === 'media') return media(target.id);
    if (target.kind !== 'scenario-export' || !target.projectId) return undefined;
    const key = { projectId: target.projectId, exportId: target.id };
    const stamp = await inspectSelectedScenarioExport(key, allowance);
    await ensureScenarioHtmlArtifactAvailable(key, signal, allowance);
    const { readScenarioHtmlArtifact } =
      await import('../../composition/persistence/scenario/export-artifacts');
    const result = await readScenarioHtmlArtifact(target.id);
    signal.throwIfAborted();
    if (
      !result ||
      result.entry.projectId !== target.projectId ||
      result.entry.id !== target.id ||
      (await inspectSelectedScenarioExport(key)) !== stamp
    )
      return undefined;
    signal.throwIfAborted();
    return result.blob;
  };
}
