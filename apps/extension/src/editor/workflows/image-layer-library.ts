import { getAggregatePresentation } from '../../composition/persistence/aggregate-presentations';
import {
  getMediaAssetBlob,
  getMediaLibraryEntry,
  getMediaThumbnail,
  listMediaLibrary,
} from '../../composition/persistence/media-library';
import type { MediaLibraryEntry } from '../../composition/persistence/media-library/contracts';
import { assertEditorRasterImageBlobCanBeRead } from '../document/file-actions/raster-intake';
import type { EditorStartItem } from '../../ui/editor-start';

export type ImageLayerLibraryItem = EditorStartItem & {
  kind: 'image' | 'screenshot';
  searchText: string;
  version: string;
};

function isInsertableImage<T extends MediaLibraryEntry>(
  entry: T | undefined
): entry is T & {
  kind: ImageLayerLibraryItem['kind'];
} {
  return Boolean(
    entry &&
    (entry.kind === 'image' || entry.kind === 'screenshot') &&
    entry.lifecycle?.trashedAt === undefined &&
    entry.savedIndependently !== false
  );
}

function contentVersion(entry: MediaLibraryEntry): string {
  return JSON.stringify([
    entry.updatedAt,
    entry.originalSaveId,
    entry.workspaceRevision,
    entry.imageContentState,
    entry.source,
  ]);
}

/** Lists local reusable images and defers thumbnail reads until a card is visible. */
export async function listImageLayerLibrary(): Promise<ImageLayerLibraryItem[]> {
  const entries = await listMediaLibrary();
  return entries.filter(isInsertableImage).map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    title: entry.filename,
    version: contentVersion(entry),
    detail: entry.width && entry.height ? `${entry.width} × ${entry.height}` : '',
    searchText: [
      entry.filename,
      entry.originalFilename,
      entry.sourceTitle,
      entry.sourceUrl,
      ...entry.tags,
    ]
      .join(' ')
      .toLowerCase(),
    ...(entry.hasThumbnail || entry.imageContentState === 'edited'
      ? { loadThumbnail: (signal: AbortSignal) => readLibraryThumbnail(entry, signal) }
      : {}),
  }));
}

async function readLibraryThumbnail(entry: MediaLibraryEntry, signal: AbortSignal) {
  signal.throwIfAborted();
  const blob =
    entry.imageContentState === 'edited'
      ? (await readCurrentPresentation(entry, signal))?.thumbnailBlob
      : (await getMediaThumbnail(entry.id))?.blob;
  signal.throwIfAborted();
  return blob;
}

async function readCurrentPresentation(entry: MediaLibraryEntry, signal?: AbortSignal) {
  const presentation = await getAggregatePresentation(
    { kind: 'image', id: entry.id },
    signal ? { signal } : undefined
  );
  return presentation?.presentationRevision === (entry.workspaceRevision ?? 0)
    ? presentation
    : undefined;
}

/** Returns the same admitted image version for preview and insertion. */
export async function readImageLayerLibraryFile(
  item: ImageLayerLibraryItem,
  signal?: AbortSignal
): Promise<File> {
  signal?.throwIfAborted();
  const entry = await getMediaLibraryEntry(item.id, { throwOnUnreadable: true });
  if (!isInsertableImage(entry) || contentVersion(entry) !== item.version) {
    throw new Error('The library image has changed.');
  }
  const blob =
    entry.imageContentState === 'edited'
      ? (await readCurrentPresentation(entry, signal))?.previewBlob
      : await getMediaAssetBlob(item.id, { throwOnUnreadable: true });
  signal?.throwIfAborted();
  const latest = await getMediaLibraryEntry(item.id);
  signal?.throwIfAborted();
  if (!blob || !isInsertableImage(latest) || contentVersion(latest) !== item.version) {
    throw new Error('The library image is unavailable.');
  }
  assertEditorRasterImageBlobCanBeRead(blob);
  return new File([blob], item.title, { type: blob.type });
}
