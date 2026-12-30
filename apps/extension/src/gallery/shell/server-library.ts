import {
  FolderError,
  MAX_PLACEMENTS,
  folderItemKey,
  indexFolders,
  parseFolderCommand,
  type FolderTarget,
} from '../../features/media-hub/folders/model';
import {
  readFolderMode,
  saveFolderMode,
  readLibraryFolders,
} from '../../composition/persistence/library-folders/commands';
import { applyCatalogFolderCommand } from '../../workflows/sync-transfer/catalog-view';
import { createOutputFilename } from '../../workflows/file-naming';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import { createLibraryFileReader } from '../../workflows/sync-transfer/editing-admission';
import {
  canMoveGalleryCard,
  canSelectGalleryCard,
  galleryFolderTarget,
  galleryFile,
  scopeGalleryItems,
} from '../library/folders/items';
import { listVideoProjectsForEditing } from '../../composition/persistence/review-workspaces/summaries';
import { reviewChoice } from '../library/review-target';
import { getRecordingTelemetry } from '../../composition/persistence/recordings/telemetry';
import { summarizeRecordingMetadata } from '../../features/media-hub/recording-metadata';
import { loadPreviewBlob } from '../library/preview/useGalleryPreviewState';
import { isGalleryMediaItem, type GalleryItem } from '../library/items/types';

export async function libraryDetails(
  catalog: Map<string, GalleryItem>,
  kind: 'projects' | 'metadata',
  id: string
) {
  for (const item of catalog.values()) {
    if (!isGalleryMediaItem(item)) continue;
    if (
      kind === 'projects' &&
      (item.entityId ?? item.id) === id &&
      item.mimeType.startsWith('video/')
    ) {
      const projects = await listVideoProjectsForEditing(id);
      return projects.map((project) => reviewChoice(project, id));
    }
    if (kind === 'metadata' && item.source.kind === 'recording' && item.source.recordingId === id) {
      const entry = await getRecordingTelemetry(id);
      return entry ? summarizeRecordingMetadata(entry) : null;
    }
  }
  throw Error('unavailable');
}

export function libraryPreviews(
  lookup: (generation: string, id: string) => GalleryItem | undefined
) {
  const entries = new Map<string, { id: string; blob: Blob }>();
  async function preview(generation: string, id: string) {
    const item = lookup(generation, id);
    if (!item) return null;
    const blob = await loadPreviewBlob(item);
    if (!blob || !lookup(generation, id)) return null;
    if (entries.size >= 32) entries.delete(entries.keys().next().value!);
    const reference = crypto.randomUUID();
    entries.set(reference, { id, blob });
    return { reference, size: blob.size, type: blob.type.split(';')[0] };
  }
  async function previewBytes(generation: string, reference: string, start: number, end: number) {
    const entry = entries.get(reference);
    if (
      !entry ||
      !lookup(generation, entry.id) ||
      start < 0 ||
      end > entry.blob.size ||
      end - start > 256 * 1024
    )
      return null;
    const bytes = await entry.blob.slice(start, end).arrayBuffer();
    return entries.get(reference) === entry && lookup(generation, entry.id)
      ? new Uint8Array(bytes)
      : null;
  }
  return { preview, previewBytes, clear: () => entries.clear() };
}

import { z } from 'zod';
import {
  applyLibraryTag,
  deleteLibrarySelection,
  trashTarget,
  blockingLibraryProjects,
} from '../library/actions/selection';
import { previewMediaFile, persistLibraryMetadata } from '../library/actions/preview';
import { moveLibraryItemsToTrash, restoreLibraryTrashItems } from '../../workflows/media-hub/trash';
import { isGallerySelectableItem, isGalleryScenarioExportItem } from '../library/items';

const target = z.strictObject({ id: z.string().min(1).max(2048), revision: z.uuid() });
const label = z.string().trim().min(1).max(2048);
const request = z.strictObject({
  targets: z.array(target).min(1).max(10000),
  change: z.union([
    z.strictObject({ action: z.enum(['usage', 'trash', 'restore', 'delete']) }),
    z.strictObject({ action: z.literal('tag'), tag: label }),
    z.strictObject({
      action: z.literal('rename'),
      filename: label,
      tags: z.array(label).max(1024),
    }),
  ]),
});

export function libraryVersions() {
  let versions = new Map<string, { signature: string; revision: string }>();
  return {
    publish(items: GalleryItem[]) {
      const next = new Map<string, { signature: string; revision: string }>();
      const rows = items.map((item) => {
        const signature = JSON.stringify(item);
        const prior = versions.get(item.id);
        const record =
          prior?.signature === signature ? prior : { signature, revision: crypto.randomUUID() };
        next.set(item.id, record);
        return { ...item, libraryRevision: record.revision };
      });
      versions = next;
      return rows;
    },
    resolve(catalog: Map<string, GalleryItem>, targets: z.infer<typeof target>[]) {
      const ids = new Set<string>();
      return targets.map(({ id, revision }) => {
        const item = catalog.get(id);
        if (ids.has(id) || !item || versions.get(id)?.revision !== revision) throw Error('stale');
        ids.add(id);
        return item;
      });
    },
    invalidate(items: GalleryItem[]) {
      for (const item of items) versions.delete(item.id);
    },
  };
}

export async function applyLibraryChange(
  versions: ReturnType<typeof libraryVersions>,
  catalog: Map<string, GalleryItem>,
  input: unknown
) {
  const { change, targets } = request.parse(input);
  const items = versions.resolve(catalog, targets);
  if (change.action === 'usage') return blockingLibraryProjects(items);
  if (change.action === 'rename' && items.length !== 1) throw Error('invalid');
  if (
    change.action !== 'rename' &&
    items.some(
      (item) =>
        !isGallerySelectableItem(item) &&
        !(change.action === 'restore' && isGalleryScenarioExportItem(item))
    )
  )
    throw Error('invalid');
  try {
    switch (change.action) {
      case 'rename':
        await persistLibraryMetadata(items[0]!, items[0]!, change.filename, change.tags);
        break;
      case 'tag':
        await applyLibraryTag(items, change.tag);
        break;
      case 'restore':
        await restoreLibraryTrashItems(items.map(trashTarget));
        break;
      case 'trash':
        await moveLibraryItemsToTrash(items.map(trashTarget));
        break;
      case 'delete':
        if ((await blockingLibraryProjects(items)).length) throw Error('in-use');
        await deleteLibrarySelection(items);
        break;
    }
    return [];
  } finally {
    versions.invalidate(items);
  }
}

export async function readConnectedFolders(input: unknown, library: boolean) {
  const { surface, enabled } = z
    .strictObject({
      kind: z.literal('library-folders'),
      surface: z.string().regex(/^[a-z-]{1,48}$/),
      enabled: z.boolean().optional(),
    })
    .parse(input);
  if (!library && surface === 'gallery') throw Error('invalid');
  if (enabled !== undefined) await saveFolderMode(surface, enabled);
  const [snapshot, mode] = await Promise.all([readLibraryFolders(), readFolderMode(surface)]);
  if (library) return { snapshot, enabled: mode };
  return {
    enabled: mode,
    snapshot: {
      ...snapshot,
      folders: snapshot.folders.filter((folder) => folder.tree === 'files'),
      placements: snapshot.placements.filter((entry) => entry.item.kind === 'media'),
      conflicts: [],
    },
  };
}

function matches(item: GalleryItem, requested: FolderTarget) {
  const actual = galleryFolderTarget(item);
  return (
    canMoveGalleryCard(item) &&
    folderItemKey(actual) === folderItemKey(requested) &&
    actual.remote?.operationId === requested.remote?.operationId &&
    actual.remote?.sourceDigest === requested.remote?.sourceDigest
  );
}

export async function applyConnectedFolderChange(
  versions: ReturnType<typeof libraryVersions>,
  catalog: Map<string, GalleryItem>,
  input: unknown
) {
  const parsed = z
    .strictObject({
      command: z.unknown(),
      targets: z.array(target).max(MAX_PLACEMENTS),
    })
    .parse(input);
  const command = parseFolderCommand(parsed.command);
  if (!command) throw Error('invalid');
  if (command.type === 'place') {
    const current = versions.resolve(catalog, parsed.targets);
    if (
      current.length !== command.items.length ||
      current.some((item, index) => !matches(item, command.items[index]!))
    )
      throw Error('stale');
  } else if (parsed.targets.length) throw Error('invalid');
  try {
    return await applyCatalogFolderCommand(command);
  } catch (error) {
    return { error: error instanceof FolderError ? error.code : 'unavailable' };
  }
}

const zipQuery = z.strictObject({
  kind: z.literal('library-zip'),
  ticket: z.uuid(),
  targets: z.array(target).min(1).max(MAX_PLACEMENTS),
  preserve: z.boolean(),
  relativeTo: z.string().min(1).max(512).nullable(),
  revision: z.string().min(1).max(512).nullable(),
});

async function connectedZip(
  versions: ReturnType<typeof libraryVersions>,
  catalog: Map<string, GalleryItem>,
  query: z.infer<typeof zipQuery>,
  signal: AbortSignal
) {
  const items = versions.resolve(catalog, query.targets);
  if (
    items.some(
      (item) =>
        !galleryFile(item) ||
        !canSelectGalleryCard(item) ||
        item.lifecycle?.trashedAt !== undefined ||
        item.folderVersionConflict
    )
  )
    throw Error('invalid');
  if (query.relativeTo && !query.preserve) throw Error('invalid');
  const snapshot = query.preserve ? await readLibraryFolders() : null;
  if (snapshot && snapshot.revision !== query.revision) throw Error('stale');
  if (query.relativeTo && snapshot) {
    const index = indexFolders(snapshot);
    const ids = new Set(items.map((item) => item.id));
    const contents = scopeGalleryItems(
      [...catalog.values()].filter((item) => item.lifecycle?.trashedAt === undefined),
      { tree: 'files', folderId: query.relativeTo, index, everywhere: false },
      true
    );
    if (contents.length !== ids.size || contents.some((item) => !ids.has(item.id)))
      throw Error('stale');
  }
  const { writeGalleryZip } = await import('../library/actions/selection-export');
  const name = await createOutputFilename({
    category: 'archives',
    type: 'media-hub-assets',
    extension: 'zip',
  });
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const blob = new Response(stream.readable).blob();
  void blob.catch(() => undefined);
  try {
    await writeGalleryZip(
      {
        writable: stream.writable,
        close: () => stream.writable.close(),
        abort: (error) => stream.writable.abort(error),
      },
      items,
      signal,
      snapshot
        ? {
            items,
            snapshot,
            preserve: true,
            relativeTo: query.relativeTo,
          }
        : undefined
    );
    const file = new File([await blob], name, { type: 'application/zip' });
    signal.throwIfAborted();
    versions.resolve(catalog, query.targets);
    return { file, omitted: 0 };
  } catch (error) {
    await stream.writable.abort().catch(() => undefined);
    throw error;
  }
}

export async function libraryDownload(
  versions: ReturnType<typeof libraryVersions>,
  catalog: Map<string, GalleryItem>,
  input: unknown,
  signal = new AbortController().signal
) {
  const query = z
    .discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('library-download'),
        target,
        original: z.boolean(),
        ticket: z.uuid().optional(),
      }),
      zipQuery,
    ])
    .parse(input);
  if (query.kind === 'library-zip') return connectedZip(versions, catalog, query, signal);
  const [item] = versions.resolve(catalog, [query.target]);
  if (!item || !galleryFile(item)) throw Error('invalid');
  const blob = isGalleryMediaItem(item)
    ? await previewMediaFile(item, query.original)
    : await runWithAssetResourceRead(() =>
        createLibraryFileReader(signal)(galleryFolderTarget(item))
      );
  signal.throwIfAborted();
  if (!blob) throw Error('unavailable');
  versions.resolve(catalog, [query.target]);
  const filename = query.original ? (item.originalFilename ?? item.filename) : item.filename;
  return { file: new File([blob], filename, { type: blob.type }), omitted: 0 };
}
