import { readGlTransitionCatalog } from '../../composition/gl-transition-presets/catalog';
import { readBackgroundCatalog } from '../../composition/background-resources/catalog';
import { z } from 'zod';
import { presentationLibraryEntry } from '../../composition/video-review/presentation-selection';
import {
  sequenceLibraryEntry,
  sequenceMicrophoneEntry,
} from '../../composition/video-review/review-resources';
import { getLibraryFacetValue } from '../../features/media-hub/library-filters';
import { blobToDataUrl } from '../../platform/media-utils/data-url';
import { getEffectBundle, listEffectBundles } from '../../composition/persistence/effect-bundles';
import { collectReviewAssetReferences } from '../../composition/persistence/review-workspaces/asset-refs';
import type {
  EffectBundleCatalogEntry,
  EffectBundleCatalogListItem,
} from '../../features/video/project/effect-bundle/catalog';
import { resolveCatalogDocument } from '../../features/video/project/effect-bundle/catalog/resolution';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import type { LoadedReview } from '../../composition/video-review/use-session';
import { projectSequenceResources } from './project-sequence';

const id = z.string().min(1).max(512);
const query = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('project-cover') }),
  z.strictObject({ kind: z.literal('sequence-original'), id }),
  z.strictObject({ kind: z.literal('presentation-library'), sequence: z.literal(true).optional() }),
  z.strictObject({
    kind: z.literal('presentation-thumbnail'),
    id,
    sequence: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal('audio-library') }),
  z.strictObject({ kind: z.literal('audio-preview'), id }),
  z.strictObject({ kind: z.literal('audio-assets') }),
  z.strictObject({ kind: z.literal('waveform') }),
  z.strictObject({ kind: z.literal('backgrounds') }),
  z.strictObject({ kind: z.literal('catalog') }),
  z.strictObject({ kind: z.literal('transitions') }),
  z.strictObject({ kind: z.literal('document'), packId: id, sourceSha256: id, documentId: id }),
  z.strictObject({ kind: z.literal('asset'), reference: id }),
]);
type Query = z.infer<typeof query>;
type Session = Pick<
  LoadedReview['session'],
  'getSnapshot' | 'readAnnotationResource' | 'subscribe'
> &
  Partial<Pick<LoadedReview['session'], 'readProjectCover'>>;

function summary(item: EffectBundleCatalogListItem): EffectBundleCatalogListItem {
  if (item.status !== 'ready') return item;
  const entry = { ...item.entry };
  delete entry.materializeDocument;
  entry.documents = entry.documents.map((document) => {
    const copy = { ...document };
    delete copy.source;
    return copy;
  });
  return { ...item, entry };
}

export async function readCatalogResource(input: unknown) {
  const request = query.parse(input);
  switch (request.kind) {
    case 'transitions':
      return { value: await readGlTransitionCatalog() };
    case 'catalog':
      return { value: (await listEffectBundles()).map(summary) };
    case 'document': {
      const entry = await getEffectBundle(request.packId);
      if (!entry || entry.sourceSha256 !== request.sourceSha256) return null;
      const resolved = await resolveCatalogDocument(entry, request.documentId);
      const document = resolved.documents.find((item) => item.id === request.documentId);
      return document?.source
        ? {
            value: {
              ...resolved,
              retainedByteLength: new TextEncoder().encode(document.source).byteLength,
              documents: [document],
            },
          }
        : null;
    }

    default:
      throw Error('invalid');
  }
}

export function projectResources(
  session: Session,
  resolve = resolveReviewAssetBytes,
  analyze?: (signal: AbortSignal) => Promise<number[] | null>,
  take?: (id: string) => Blob | undefined,
  sequenceMedia?: LoadedReview['sequenceMedia']
) {
  let waveform: Promise<number[] | null> | undefined;
  const controller = new AbortController();
  const sequence =
    sequenceMedia && projectSequenceResources(session, sequenceMedia, controller.signal);
  const previews = new Map<string, File>();
  const references = new WeakMap<object, ReadonlySet<string>>();
  function owns(reference: string) {
    if (reference.startsWith('sequence:')) return !!sequence?.file(reference);
    if (previews.has(reference) || take?.(reference)) return true;

    const { workspace } = session.getSnapshot().snapshot;
    let retained = references.get(workspace);
    if (!retained) {
      retained = collectReviewAssetReferences(workspace);
      references.set(workspace, retained);
    }
    return retained.has(reference);
  }
  async function asset(reference: string) {
    if (reference.startsWith('sequence:')) return sequence?.file(reference) ?? null;
    const preview = previews.get(reference) ?? take?.(reference);
    if (preview) return preview;
    if (!owns(reference)) return null;
    const file =
      (await session.readAnnotationResource(reference, new AbortController().signal)) ??
      (await resolve(reference));
    return owns(reference) ? file : null;
  }
  return {
    asset,
    owns,
    originals: () => sequence?.active() ?? [],
    dispose() {
      previews.clear();
      controller.abort();
    },
    async read(input: unknown) {
      controller.signal.throwIfAborted();
      const request = query.parse(input);
      switch (request.kind) {
        case 'project-cover': {
          const blob = await session.readProjectCover?.();
          if (!blob || blob.size > 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(blob.type))
            return { value: null };
          return { value: await blobToDataUrl(blob) };
        }
        case 'sequence-original':
          return sequence ? await sequence.read(request.id) : null;
        case 'presentation-thumbnail': {
          const { getMediaLibraryEntry } =
            await import('../../composition/persistence/media-library');
          const entry = await getMediaLibraryEntry(request.id);
          const eligible = request.sequence ? sequenceLibraryEntry : presentationLibraryEntry;
          if (!entry || !eligible(entry)) return { value: null };
          const { ensureGalleryItemThumbnail } = await import('../library/items/thumbnails');
          const { createGalleryMediaItem } = await import('../library/items/types');
          const item = createGalleryMediaItem({ ...entry, hasThumbnail: false });
          const blob = (await ensureGalleryItemThumbnail(item, controller.signal, 'read-only'))
            ?.blob;
          if (!blob || blob.size > 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(blob.type))
            return { value: null };
          const url = await blobToDataUrl(blob);
          const current = await getMediaLibraryEntry(request.id);
          controller.signal.throwIfAborted();
          return {
            value:
              current &&
              eligible(current) &&
              current.updatedAt === entry.updatedAt &&
              current.originalSaveId === entry.originalSaveId
                ? url
                : null,
          };
        }
        case 'presentation-library':
        case 'audio-library': {
          const { listMediaLibrary } = await import('../../composition/persistence/media-library');
          const { listGallerySavedViews } =
            await import('../../composition/persistence/gallery-saved-views');
          const [items, views] = await Promise.all([listMediaLibrary(), listGallerySavedViews()]);
          controller.signal.throwIfAborted();
          if (request.kind === 'presentation-library') {
            const cards = items
              .filter((item) =>
                request.sequence
                  ? sequenceLibraryEntry(item) || sequenceMicrophoneEntry(item)
                  : presentationLibraryEntry(item)
              )
              .map((item) => {
                const {
                  id,
                  kind,
                  filename,
                  mimeType,
                  size,
                  width,
                  height,
                  duration,
                  createdAt,
                  updatedAt,
                  tags,
                  lifecycle,
                } = item;
                const host = getLibraryFacetValue(item, 'source', 0);
                return {
                  id,
                  kind,
                  filename,
                  mimeType,
                  size,
                  width,
                  height,
                  duration,
                  createdAt,
                  updatedAt,
                  tags,
                  sourceUrl: host ? 'https://' + host : null,
                  ...(request.sequence && sequenceMicrophoneEntry(item)
                    ? { microphone: true }
                    : {}),
                  ...(lifecycle ? { lifecycle: { storageClass: lifecycle.storageClass } } : {}),
                };
              });
            return {
              value: [
                cards,
                views.filter((view) =>
                  ['all', 'screenshot', 'recording', 'audio'].includes(view.folderFilter)
                ),
              ],
            };
          }
          return {
            value: [
              items.filter(
                (item) => item.kind === 'audio' && item.lifecycle?.trashedAt === undefined
              ),
              views.filter((view) => ['audio', 'all'].includes(view.folderFilter)),
            ],
          };
        }
        case 'audio-preview': {
          const { readLibraryAudioBindingSource } =
            await import('../../composition/persistence/projects/library-asset-binding');
          const { file } = await readLibraryAudioBindingSource(request.id);
          controller.signal.throwIfAborted();
          const reference = crypto.randomUUID();
          if (previews.size >= 8) previews.delete(previews.keys().next().value!);
          previews.set(reference, file);
          return { attachment: { reference, size: file.size, type: file.type } };
        }
        case 'audio-assets': {
          const { audio } = session.getSnapshot().document.advancedContent;
          const ids = new Set([...audio.voiceover, ...audio.music].map((clip) => clip.assetId));
          const { listMediaLibrary } = await import('../../composition/persistence/media-library');
          const items = await listMediaLibrary({ includeProjectRetained: true });
          controller.signal.throwIfAborted();
          const metadata = new Map<string, { filename: string; duration?: number }>();
          for (const item of items) {
            if (item.source.kind !== 'project-asset') continue;
            const id = 'project-asset:' + item.source.projectAssetId;
            if (ids.has(id) && owns(id))
              metadata.set(id, {
                filename: item.filename,
                ...(item.duration !== null ? { duration: item.duration } : {}),
              });
          }
          const missing = [...ids].filter((id) => !metadata.has(id) && owns(id));
          if (missing.length) {
            const { boundAudioNames } =
              await import('../../composition/persistence/projects/library-audio-source');
            for (const [id, info] of await boundAudioNames(missing).catch(() => []))
              metadata.set(id, info);
          }
          controller.signal.throwIfAborted();
          return { value: [...metadata].filter(([id]) => owns(id)) };
        }
        case 'waveform': {
          if (!analyze) return null;
          waveform ??= analyze(controller.signal).catch((error) => {
            waveform = undefined;
            throw error;
          });
          const value = await waveform;
          controller.signal.throwIfAborted();
          return { value };
        }
        case 'backgrounds':
          return { value: await readBackgroundCatalog() };
        case 'catalog':
        case 'document':
        case 'transitions':
          return readCatalogResource(request);
        case 'asset': {
          if (request.reference.startsWith('sequence:')) return null;
          const file = await asset(request.reference);
          return file
            ? { attachment: { reference: request.reference, size: file.size, type: file.type } }
            : { value: null };
        }
      }
    },
  };
}

export function connectedResources(
  read: (request: Query) => Promise<unknown>,
  scope: () => object | undefined = () => undefined
) {
  const cache = new WeakMap<object, Map<string, Promise<Blob | null>>>();
  async function load(reference: string) {
    const grant = (await read({ kind: 'asset', reference })) as {
      url: string;
      type: string;
      size: number;
    } | null;
    if (!grant) return null;
    const response = await fetch(grant.url, { redirect: 'error' });
    if (!response.ok) throw Error('asset-unavailable');
    const file = await response.blob();
    if (file.size !== grant.size) throw Error('asset-unavailable');
    return file.slice(0, file.size, grant.type);
  }
  return {
    waveform: () => read({ kind: 'waveform' }) as Promise<number[] | null>,
    backgrounds: () => read({ kind: 'backgrounds' }) as ReturnType<typeof readBackgroundCatalog>,
    transitions: () => read({ kind: 'transitions' }) as ReturnType<typeof readGlTransitionCatalog>,
    async catalog() {
      const items = (await read({ kind: 'catalog' })) as EffectBundleCatalogListItem[];
      for (const item of items) {
        if (item.status !== 'ready') continue;
        const { packId, sourceSha256 } = item.entry;
        item.entry.materializeDocument = (documentId) =>
          read({
            kind: 'document',
            packId,
            sourceSha256,
            documentId,
          }) as Promise<EffectBundleCatalogEntry>;
      }
      return items;
    },
    async asset(reference: string, signal?: AbortSignal) {
      signal?.throwIfAborted();
      const owner = scope();
      if (!owner) return null;
      const entries = cache.get(owner) ?? new Map<string, Promise<Blob | null>>();
      cache.set(owner, entries);
      let result = entries.get(reference);
      if (!result) {
        if (entries.size >= 4) entries.delete(entries.keys().next().value!);
        result = load(reference);
        entries.set(reference, result);
      }
      let file: Blob | null = null;
      try {
        file = await result;
        signal?.throwIfAborted();
        return file;
      } finally {
        // Share in-flight reads. Keep only small image blobs needed for local gestures.
        if (
          entries.get(reference) === result &&
          (!file?.type.startsWith('image/') || file.size > 4 * 1024 * 1024)
        )
          entries.delete(reference);
      }
    },
  };
}
