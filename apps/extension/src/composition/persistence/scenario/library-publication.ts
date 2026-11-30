import { createImageWorkspaceIdentity } from '../image-workspaces/identity';
import { captureMediaInTransaction } from '../sync-capture/capture';
import { SCENARIO_CAPTURE_STORES } from '../sync-capture/scenario-snapshot';
import { collectScenarioResourceReferences } from './resource-references';
import { promoteReferencedMediaLifecycles } from '../library-lifecycle/promotion';
import type { ScenarioProjectEntry } from './contracts';
import {
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  IMAGE_WORKSPACE_IDENTITIES_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  STORE_NAME,
} from '../infrastructure/indexed-db/core';
import type { IDBPTransaction } from 'idb';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { parseAssetRef, type AssetRef } from '../assets';
import { scenarioChildUsesMedia } from '../media-library/dependencies';
import { createLibraryLifecycle } from '../library-lifecycle/contracts';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import type { MediaLibraryEntry } from '../media-library/contracts';
import type { ScenarioAssetEntry } from './contracts';
import { parseScenarioAssetEntry } from './read-guards';
import { parseProjectAssetEntry } from '../projects/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';

const SCENARIO_LIBRARY_OWNER_KIND = 'media-library';
const SCENARIO_LIBRARY_ASSET_ROLE = 'source';

type ScenarioLibraryTransaction = IDBPTransaction<unknown, string[], 'readwrite'>;
type ScenarioLibraryRead = {
  objectStore(name: string): { get(key: string): Promise<unknown> };
};

export class UnavailableBorrowedScenarioSourceError extends Error {
  constructor(message = 'Borrowed scenario source is unavailable.') {
    super(message);
    this.name = 'UnavailableBorrowedScenarioSourceError';
  }
}

/** A newly linked frozen representation must retain a valid logical Library origin. */
export async function assertNewScenarioGallerySource(
  tx: ScenarioLibraryTransaction,
  asset: ScenarioAssetEntry,
  previous: ScenarioAssetEntry | null
): Promise<void> {
  const mediaId = asset.galleryAssetId;
  if (!mediaId || asset.borrowedMediaId || previous?.galleryAssetId === mediaId) return;
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
  if (!media || media.id !== mediaId)
    throw new UnavailableBorrowedScenarioSourceError('Scenario Library source is unavailable.');
}

export function scenarioLibraryMediaId(assetId: string): string {
  return `scenario-asset:${assetId}`;
}

export function scenarioAssetOriginalId(asset: ScenarioAssetEntry): string {
  return asset.borrowedMediaId ?? asset.galleryAssetId ?? scenarioLibraryMediaId(asset.id);
}

/** Existing borrowed children keep their original bytes when the Library presentation is edited. */
export async function assertBorrowedScenarioAssetSource(
  tx: ScenarioLibraryRead,
  asset: ScenarioAssetEntry
): Promise<MediaLibraryEntry> {
  return (await readBorrowedScenarioAssetBinding(tx, asset)).media;
}

/** Read the Library identity and immutable object reference from the same native transaction. */
export async function readBorrowedScenarioAssetBinding(
  tx: ScenarioLibraryRead,
  asset: ScenarioAssetEntry
): Promise<{ media: MediaLibraryEntry; ref: AssetRef }> {
  const mediaId = asset.borrowedMediaId;
  if (!mediaId)
    throw new UnavailableBorrowedScenarioSourceError(
      'Scenario child has no borrowed media identity.'
    );
  const media = parseMediaLibraryEntry(await tx.objectStore(MEDIA_LIBRARY_STORE).get(mediaId));
  if (
    !media ||
    media.id !== mediaId ||
    media.mimeType !== asset.mimeType ||
    media.size !== asset.size
  )
    throw new UnavailableBorrowedScenarioSourceError();
  let sourceAssetId: string | null = null;
  if (media.source.kind === 'stored-asset') sourceAssetId = media.source.assetId;
  else if (media.source.kind === 'project-asset') {
    sourceAssetId =
      parseProjectAssetEntry(
        await tx.objectStore(PROJECT_ASSETS_STORE).get(media.source.projectAssetId)
      )?.assetId ?? null;
  } else if (media.source.kind === 'recording') {
    sourceAssetId =
      parseRecordingEntry(await tx.objectStore(STORE_NAME).get(media.source.recordingId))
        ?.assetId ?? null;
  }
  if (sourceAssetId !== asset.assetId)
    throw new UnavailableBorrowedScenarioSourceError('Borrowed scenario source has changed.');
  const ref = parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(asset.assetId));
  if (
    !ref ||
    ref.assetId !== asset.assetId ||
    ref.size !== asset.size ||
    ref.mimeType !== asset.mimeType
  )
    throw new UnavailableBorrowedScenarioSourceError('Borrowed scenario object is unavailable.');
  return { media, ref };
}

/** Creation still requires a pristine Library presentation. */
export async function assertBorrowedScenarioAsset(
  tx: ScenarioLibraryTransaction,
  asset: ScenarioAssetEntry
): Promise<void> {
  const media = await assertBorrowedScenarioAssetSource(tx, asset);
  if (media.workspaceRevision !== 0 || media.imageContentState === 'edited')
    throw new UnavailableBorrowedScenarioSourceError();
}

function buildScenarioLibraryEntry(
  asset: ScenarioAssetEntry,
  savedIndependently: boolean
): MediaLibraryEntry {
  const extension =
    asset.mimeType === 'audio/webm' ? 'webm' : asset.mimeType.split('/')[1] || 'bin';
  const filename = `Scenario ${asset.duration === undefined ? 'image' : 'audio'} ${asset.id}.${extension}`;
  return {
    id: scenarioLibraryMediaId(asset.id),
    kind: asset.duration === undefined ? 'image' : 'audio',
    source: { kind: 'stored-asset', assetId: asset.assetId },
    filename,
    originalFilename: filename,
    createdAt: asset.createdAt,
    updatedAt: asset.createdAt,
    size: asset.size,
    mimeType: asset.mimeType,
    width: asset.duration === undefined ? asset.width : null,
    height: asset.duration === undefined ? asset.height : null,
    duration: asset.duration ?? null,
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    tags: [],
    lifecycle: createLibraryLifecycle('library', asset.createdAt),
    savedIndependently,
    workspaceRevision: 0,
  };
}

/** Adds only missing library identity, preserving user edits on an existing entry. */
export async function publishScenarioAssetToLibrary(
  tx: ScenarioLibraryTransaction,
  asset: ScenarioAssetEntry,
  savedIndependently = false
): Promise<boolean> {
  // Rendered Library imports are project-private snapshots, not new publications.
  if (asset.galleryAssetId && !asset.borrowedMediaId) return false;
  const mediaId = scenarioLibraryMediaId(asset.id);
  const mediaStore = tx.objectStore(MEDIA_LIBRARY_STORE);
  const ownerStore = tx.objectStore(ASSET_OWNERS_STORE);
  const rawMedia: unknown = await mediaStore.get(mediaId);
  const existing = parseMediaLibraryEntry(rawMedia);
  if (
    rawMedia !== undefined &&
    (!existing || existing.id !== mediaId || existing.source.kind !== 'stored-asset')
  ) {
    throw new Error(`Scenario library identity ${mediaId} is occupied.`);
  }
  const publishedAssetId =
    existing?.source.kind === 'stored-asset' ? existing.source.assetId : asset.assetId;
  const ownerKey = [SCENARIO_LIBRARY_OWNER_KIND, mediaId, SCENARIO_LIBRARY_ASSET_ROLE];
  const rawOwner: unknown = await ownerStore.get(ownerKey);
  if (rawOwner !== undefined) {
    if (
      typeof rawOwner !== 'object' ||
      rawOwner === null ||
      !('assetId' in rawOwner) ||
      rawOwner.assetId !== publishedAssetId
    ) {
      throw new Error(`Scenario library owner ${mediaId} is occupied.`);
    }
  } else {
    await ownerStore.put!({
      assetId: publishedAssetId,
      ownerId: mediaId,
      ownerKind: SCENARIO_LIBRARY_OWNER_KIND,
      role: SCENARIO_LIBRARY_ASSET_ROLE,
    });
  }
  if (!existing) {
    const entry = buildScenarioLibraryEntry(asset, savedIndependently);
    if (entry.kind === 'image' || entry.kind === 'screenshot')
      await createImageWorkspaceIdentity(tx, mediaId);
    await mediaStore.put!(entry);
    await captureMediaInTransaction(tx, mediaId);
  }
  return !existing;
}

/** Explicit, idempotent maintenance for scenario children saved before library publication. */
export async function backfillScenarioLibraryAssets(
  options: { validateBorrowedSources?: boolean } = {}
): Promise<number> {
  return runWithIndexedDbMutation(async (db) => {
    const tx = db.transaction(
      [
        ...SCENARIO_CAPTURE_STORES,
        SCENARIO_ASSETS_STORE,
        ASSET_REFS_STORE,
        ASSET_OWNERS_STORE,
        IMAGE_WORKSPACE_IDENTITIES_STORE,
        MEDIA_LIBRARY_STORE,
        PROJECT_ASSETS_STORE,
        STORE_NAME,
      ],
      'readwrite'
    );
    try {
      const rawAssets: unknown[] = await tx.objectStore(SCENARIO_ASSETS_STORE).getAll();
      let published = 0;
      for (const raw of rawAssets) {
        const asset = parseScenarioAssetEntry(raw);
        if (!asset) continue;
        if (asset.borrowedMediaId) {
          if (options.validateBorrowedSources !== false)
            await assertBorrowedScenarioAssetSource(tx, asset);
          continue;
        }
        const ref = parseAssetRef(await tx.objectStore(ASSET_REFS_STORE).get(asset.assetId));
        if (!ref || ref.assetId !== asset.assetId || ref.size !== asset.size) continue;
        if (await publishScenarioAssetToLibrary(tx, asset)) published += 1;
      }
      await tx.done;
      return published;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Transaction may already be closed. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  });
}

/** A replaced Library version must not retarget frozen scenario resource bytes. */
export async function freezeScenarioMediaRepresentations(
  tx: ScenarioLibraryTransaction,
  media: MediaLibraryEntry
): Promise<void> {
  const store = tx.objectStore(SCENARIO_ASSETS_STORE);
  for (const raw of await store.getAll()) {
    const asset = parseScenarioAssetEntry(raw);
    if (!asset) throw new Error('Scenario resource authority is invalid.');
    if (!scenarioChildUsesMedia(asset, media)) continue;
    const { borrowedMediaId: _borrowedMediaId, ...frozen } = asset;
    await store.put!({ ...frozen, galleryAssetId: media.id });
  }
}

/** Current and retained versions keep their logical Library origins permanent. */
export async function promoteScenarioSourceLifecycles(
  tx: ScenarioLibraryTransaction,
  entry: ScenarioProjectEntry,
  now: number
): Promise<void> {
  const { assets: childIds } = collectScenarioResourceReferences(entry);
  const mediaIds = new Set<string>();
  for (const id of childIds) {
    const child = parseScenarioAssetEntry(await tx.objectStore(SCENARIO_ASSETS_STORE).get(id));
    if (child?.projectId !== entry.id) continue;
    mediaIds.add(scenarioAssetOriginalId(child));
  }
  await promoteReferencedMediaLifecycles({
    mediaIds,
    mediaStore: tx.objectStore(MEDIA_LIBRARY_STORE),
    recordingStore: tx.objectStore(STORE_NAME),
    now,
  });
}
