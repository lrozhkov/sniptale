import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import type { IDBPDatabase, IDBPTransaction } from 'idb';
import { VideoProjectClipType } from '../../../features/video/project/types';
import {
  isExportReadyVideoProject,
  type VideoProjectMetadata,
} from '../../../features/video/project/validation';
import type { AssetRef } from '../assets/contracts';
import { parseAssetOwner, parseAssetRef } from '../assets/guards';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  PROJECT_EXPORT_INPUTS_STORE,
  VIDEO_PROJECTS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { hydratePersistedVideoProjectHistory } from './history-codec';
import {
  VIDEO_PROJECT_HISTORY_OWNER_KIND,
  videoProjectHistoryAssetBindings,
} from './history-contracts';
import { parseVideoProjectEntry } from './read-guards';

function collectProjectFonts(project: VideoProjectMetadata, retained: Set<string>) {
  const retain = (value: unknown) => {
    if (isLibraryFont(value) && value.startsWith('face-file-')) retained.add(value);
  };
  retain(project.watermark?.text.font);
  for (const clip of project.clips) {
    if (clip.type === VideoProjectClipType.TEXT) retain(clip.title?.appearance?.family);
  }
  for (const text of project.textDocuments ?? []) {
    retain(text.captions?.style.font);
    for (const fragment of text.document.fragments) retain(fragment.style?.font);
  }
}

async function readSnapshot(
  tx: IDBPTransaction<unknown, string[], 'readonly' | 'readwrite'>,
  id: IDBValidKey
) {
  const entry = parseVideoProjectEntry(await tx.objectStore(VIDEO_PROJECTS_STORE).get(id));
  if (!entry || entry.id !== id) throw new Error('Video project is unavailable.');
  const refs: AssetRef[] = [];
  for (const { role, assetId } of videoProjectHistoryAssetBindings(entry.history)) {
    const owner = parseAssetOwner(
      await tx
        .objectStore(ASSET_OWNERS_STORE)
        .get([VIDEO_PROJECT_HISTORY_OWNER_KIND, entry.id, role])
    );
    const ref = parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(assetId));
    if (
      !owner ||
      owner.ownerKind !== VIDEO_PROJECT_HISTORY_OWNER_KIND ||
      owner.ownerId !== entry.id ||
      owner.role !== role ||
      owner.assetId !== assetId ||
      !ref ||
      ref.assetId !== assetId
    )
      throw new Error('Video history binding is unavailable.');
    refs.push(ref);
  }
  // Inverse values depend on the head. Bind both, including legacy heads without a revision.
  const digest = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([entry, refs]))));
  return { entry, refs, digest };
}

/** Read one bounded history at a time, outside the final native deletion transaction. */
export async function prepareNativeFontReferences(db: IDBPDatabase, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const snapshots = new Map<string, string>();
  const historyFonts = new Set<string>();
  for (const key of await db.getAllKeys(VIDEO_PROJECTS_STORE)) {
    signal?.throwIfAborted();
    const tx = db.transaction([VIDEO_PROJECTS_STORE, ASSET_REFS_STORE, ASSET_OWNERS_STORE]);
    const { entry, refs, digest } = await readSnapshot(tx, key);
    await tx.done;
    if (entry.history) {
      await hydratePersistedVideoProjectHistory({
        history: entry.history,
        current: entry.project,
        refs,
        ...(signal ? { signal } : {}),
        visit: (project) => collectProjectFonts(project, historyFonts),
      });
    }
    snapshots.set(entry.id, digest);
  }
  signal?.throwIfAborted();
  return async (tx: IndexedDbWriteTransaction, retained: Set<string>): Promise<void> => {
    signal?.throwIfAborted();
    if ((await tx.objectStore(VIDEO_PROJECTS_STORE).count()) !== snapshots.size)
      throw new Error('Video project set changed.');
    for (const [id, prepared] of snapshots) {
      signal?.throwIfAborted();
      const { entry, digest } = await readSnapshot(tx, id);
      if (digest !== prepared) throw new Error('Video project changed during font collection.');
      collectProjectFonts(entry.project, retained);
    }
    for (const font of historyFonts) retained.add(font);
    // A detached render can outlive the originating project.
    let cursor = await tx.objectStore(PROJECT_EXPORT_INPUTS_STORE).openCursor();
    while (cursor) {
      const raw: unknown = cursor.value;
      if (!isRecord(raw) || !isExportReadyVideoProject(raw['project']))
        throw new Error('Video export input is unavailable.');
      collectProjectFonts(raw['project'], retained);
      cursor = await cursor.continue();
    }
    signal?.throwIfAborted();
  };
}
