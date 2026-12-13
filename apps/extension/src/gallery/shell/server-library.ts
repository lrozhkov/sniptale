import { listVideoProjectsForEditing } from '../../composition/persistence/review-workspaces/summaries';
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
      return projects.map(({ aggregateId, name, updatedAt }) => ({
        id: aggregateId,
        name,
        updatedAt,
      }));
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

export async function libraryDownload(
  versions: ReturnType<typeof libraryVersions>,
  catalog: Map<string, GalleryItem>,
  input: unknown
) {
  const query = z
    .strictObject({ kind: z.literal('library-download'), target, original: z.boolean() })
    .parse(input);
  const [item] = versions.resolve(catalog, [query.target]);
  if (!item || !isGalleryMediaItem(item)) throw Error('invalid');
  const blob = await previewMediaFile(item, query.original);
  versions.resolve(catalog, [query.target]);
  const filename = query.original ? (item.originalFilename ?? item.filename) : item.filename;
  return { file: new File([blob], filename, { type: blob.type }), omitted: 0 };
}
