import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { useEffect, useRef } from 'react';
import { listMediaLibrary, getMediaLibraryEntry } from '../persistence/media-library';
import type { MediaLibraryItem } from '../persistence/media-library/contracts';
import type { SyncRemoteCatalogCard } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import type { FolderItem } from '../../features/media-hub/folders/model';
import { connectedPicker } from './folders';

/** A catalog row has no native source until the owner admits the chosen version. */
export type PickerMedia = Omit<MediaLibraryItem, 'source'> &
  Partial<Pick<MediaLibraryItem, 'source'>> & {
    folderItem?: FolderItem;
    remote?: SyncRemoteCatalogCard;
    prepareNative?: boolean;
  };

export type PickerChoice = Pick<PickerMedia, 'id' | 'folderItem' | 'remote' | 'prepareNative'> &
  Partial<Pick<PickerMedia, 'kind' | 'mimeType' | 'originalSaveId'>>;

export function needsPickerPreparation(item: PickerChoice): boolean {
  return !!(item.remote || item.folderItem || item.prepareNative);
}

/** A new gesture replaces any uncommitted preparation. Local callbacks retain their timing. */
export function usePickerPreparation() {
  const pending = useRef<AbortController | null>(null);
  const cancel = () => pending.current?.abort();
  useEffect(() => () => pending.current?.abort(), []);
  function run(
    items: readonly PickerChoice[],
    accept: (ids: string[]) => Promise<void> | void
  ): Promise<void> {
    cancel();
    const request = new AbortController();
    pending.current = request;
    return (async () => {
      const ids: string[] = [];
      for (const item of items) {
        const id = needsPickerPreparation(item)
          ? await preparePickerMedia(item, request.signal)
          : item.id;
        request.signal.throwIfAborted();
        ids.push(id);
      }
      await accept(ids);
    })()
      .catch((error: unknown) => {
        if (!request.signal.aborted) throw error;
      })
      .finally(() => {
        if (request === pending.current) pending.current = null;
      });
  }
  return { run, cancel };
}

/** Read the verified local copy only. Never fetch bytes or enumerate dependent exports here. */
export async function readPickerRemote(): Promise<SyncRemoteCatalogCard[]> {
  if (typeof indexedDB === 'undefined' || connectedPicker()) return [];
  const { readPersistedSyncCatalogCards } =
    await import('../../workflows/sync-transfer/catalog-view');
  // Advisory metadata failure must not block opening a valid local file.
  const cards = await readPersistedSyncCatalogCards().catch(() => []);
  return cards.filter(
    (card) => !card.scenarioExport && !card.deleted && card.lifecycle?.trashedAt === undefined
  );
}

/** Locally edited media can still depend on a previously unloaded original. */
export async function pickerSyncActive() {
  if (typeof indexedDB === 'undefined' || connectedPicker()) return false;
  const { hasActiveCatalogConnection } = await import('../../workflows/sync-transfer/catalog-view');
  return hasActiveCatalogConnection().catch(() => false);
}

export function pickerRemoteId(card: SyncRemoteCatalogCard) {
  return 'catalog:' + card.selection.operationId + ':' + card.selection.sourceDigest;
}

/** Project cards and the media they reference have independent identities. */
export function pickerProjects(
  cards: readonly SyncRemoteCatalogCard[],
  kind: 'scenario-project' | 'video-review' | 'image-project',
  localIds: readonly string[]
) {
  const present = new Set(localIds);
  return cards.flatMap((card) => {
    if (card.selection.rootKind !== kind || card.scenarioExport) return [];
    const id = card.selection.rootId;
    if (present.has(id) && card.materialized && !card.conflict) return [];
    return [
      {
        id: pickerRemoteId(card),
        folderItem: { kind, id },
        title: card.label,
        updatedAt: card.updatedAt,
        unavailable: card.conflict || present.has(id) || card.unavailable,
        prepare: (signal: AbortSignal) => preparePickerVersion(card, signal),
      },
    ];
  });
}

/** Preserve competing versions. Only the exact native receipt may coalesce two rows. */
export function pickerMediaRows(
  local: readonly MediaLibraryItem[],
  cards: readonly SyncRemoteCatalogCard[],
  active = false
): PickerMedia[] {
  const rows: PickerMedia[] = local
    .filter((item) => item.savedIndependently !== false && item.lifecycle?.trashedAt === undefined)
    .map((item) => (active ? { ...item, prepareNative: true } : item));
  const byId = new Map(rows.map((item, index) => [item.id, index]));
  const hidden = new Set(local.filter((item) => !byId.has(item.id)).map((item) => item.id));
  for (const card of cards) {
    if (card.selection.rootKind !== 'media' || !card.mimeType) continue;
    const id = card.selection.rootId;
    if (hidden.has(id)) continue;
    const index = byId.get(id);
    if (index !== undefined && card.materialized && !card.conflict) {
      rows[index] = { ...rows[index]!, remote: card };
      continue;
    }
    const kind = card.mediaKind ?? card.kind;
    if (
      kind === 'image-project' ||
      kind === 'scenario' ||
      kind === 'video-review' ||
      kind === 'video-project'
    )
      continue;
    const conflict = index !== undefined || card.conflict;
    rows.push({
      id: pickerRemoteId(card),
      folderItem: { kind: 'media', id },
      kind,
      filename: card.label,
      originalFilename: card.originalFilename ?? card.label,
      mimeType: card.mimeType,
      size: card.size,
      width: card.width ?? null,
      height: card.height ?? null,
      duration: card.duration ?? null,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
      tags: card.tags,
      sourceUrl: card.sourceUrl ?? null,
      sourceTitle: card.sourceTitle ?? null,
      sourceFavicon: null,
      hasThumbnail: false,
      ...(card.recordingGroup && { recordingGroup: card.recordingGroup }),
      ...(card.lifecycle && { lifecycle: card.lifecycle }),
      remote: conflict ? { ...card, conflict: true } : card,
    });
  }
  return rows;
}

export async function listPickerMedia(): Promise<PickerMedia[]> {
  const [local, cards, active] = await Promise.all([
    listMediaLibrary(),
    readPickerRemote(),
    pickerSyncActive(),
  ]);
  return pickerMediaRows(local, cards, active);
}

/** Wait for this exact replica, then recheck the causal receipt after native cache admission. */
async function preparePickerVersion(card: SyncRemoteCatalogCard, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { selection } = card;
  if (
    card.conflict ||
    card.deleted ||
    card.lifecycle?.trashedAt !== undefined ||
    card.scenarioExport
  )
    throw Error('Version unavailable');
  const { isCurrentCatalogSelection } = await import('../../workflows/sync-transfer/catalog-view');
  signal?.throwIfAborted();
  if (!card.materialized && !(await isCurrentCatalogSelection(selection))) {
    if (card.unavailable) throw Error('Version unavailable');
    const { createSyncProductClient } =
      await import('../../platform/runtime-messaging/sync-product-client');
    signal?.throwIfAborted();
    const client = createSyncProductClient();
    const accepted = await client.prepareReplica(selection, true);
    if (accepted.kind !== 'accepted') throw Error('Preparation refused');
    const cancel = () => {
      void client.cancel(accepted.requestId).catch(() => undefined);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    try {
      const result = await client.waitForOperation(accepted.requestId, signal);
      const completion = result.completion;
      if (
        result.job?.state !== 'ready' ||
        completion?.kind !== 'replica' ||
        completion.selection.rootKind !== selection.rootKind ||
        completion.selection.rootId !== selection.rootId ||
        completion.selection.operationId !== selection.operationId ||
        completion.selection.sourceDigest !== selection.sourceDigest
      )
        throw Error('Version changed');
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }
  signal?.throwIfAborted();
  const options = card.materialized ? { allowPaused: true as const } : undefined;
  if (!(await isCurrentCatalogSelection(selection, options))) throw Error('Version changed');
  const { ensureNativeEditingRootAvailable } =
    await import('../../workflows/sync-transfer/editing-admission');
  signal?.throwIfAborted();
  await ensureNativeEditingRootAvailable(
    { rootKind: selection.rootKind, rootId: selection.rootId },
    { fromPicker: true }
  );
  if (!(await isCurrentCatalogSelection(selection, options))) throw Error('Version changed');
  signal?.throwIfAborted();
  return selection.rootId;
}

/** The host keeps selection authority in connected sessions. A failed read never falls back to local storage. */
export async function preparePickerMedia(
  item: PickerChoice,
  signal?: AbortSignal
): Promise<string> {
  signal?.throwIfAborted();
  const expected = item.folderItem?.id ?? item.id;
  if (item.folderItem && item.folderItem.kind !== 'media') throw Error('Not media');
  const connection = connectedPicker();
  if (connection) {
    const response = await connection.read({ kind: 'prepare-library-item', id: item.id });
    signal?.throwIfAborted();
    if (!isRecord(response) || response['id'] !== expected) throw Error('Version changed');
    return expected;
  }
  const { remote } = item;
  if (remote && (remote.selection.rootKind !== 'media' || remote.selection.rootId !== expected))
    throw Error('Version changed');
  if (!remote) {
    if (item.folderItem) throw Error('Unavailable host');
    if (!item.prepareNative) return item.id;
    const { ensureNativeEditingRootAvailable } =
      await import('../../workflows/sync-transfer/editing-admission');
    signal?.throwIfAborted();
    await ensureNativeEditingRootAvailable(
      { rootKind: 'media', rootId: expected },
      { fromPicker: true }
    );
    signal?.throwIfAborted();
  }
  const id = remote ? await preparePickerVersion(remote, signal) : expected;
  const entry = await getMediaLibraryEntry(id, { throwOnUnreadable: true });
  signal?.throwIfAborted();
  if (
    !entry ||
    entry.id !== id ||
    entry.savedIndependently === false ||
    entry.lifecycle?.trashedAt !== undefined ||
    (item.kind && entry.kind !== item.kind) ||
    (item.mimeType && entry.mimeType !== item.mimeType) ||
    (item.originalSaveId !== undefined && entry.originalSaveId !== item.originalSaveId) ||
    (remote?.mediaKind && entry.kind !== remote.mediaKind) ||
    (remote && entry.mimeType !== remote.mimeType)
  )
    throw Error('Media unavailable');
  return id;
}
