import { parsePortableGallerySavedViews } from '../../composition/persistence/gallery-saved-views';
import type {
  ReviewStartSource,
  StartCatalog,
  StartOperation,
  StartVideo,
} from '../../composition/video-review/start-source';
import { createRecordingMediaId } from '../../features/media-hub/media-id';
import { assertSafeProjectAssetStorageInput } from '../../features/media-hub/project-assets';
import { dataUrlToBlob } from '../../platform/media-utils/data-url';
import { hasPotentialMediaFileConflicts } from '../library/actions/media-file-conflicts';
import { isGalleryMediaItem, type GalleryItem } from '../library/items/types';
import { requireStartVideo, startVideos } from '../../composition/video-review/start-catalog';
import { resolveMediaImportMimeType } from '../../features/media-hub/media-import-profile';

interface StartConnection {
  idleGeneration(): string | null;
  read(query: unknown): Promise<unknown>;
  navigate(id: string): Promise<unknown>;
  create(id: string): Promise<unknown>;
  libraryFile(file: File, action: 'inspect' | 'import', signal: AbortSignal): Promise<unknown>;
}

function startCatalog(items: GalleryItem[]): StartCatalog {
  const projects: StartCatalog['projects'] = [];
  for (const item of items) {
    if (item.type === 'quick-edit-project' && item.lifecycle?.trashedAt === undefined)
      projects.push({
        ...item.project,
        thumbnailId: item.id,
        folderItem: { kind: 'video-review', id: item.project.aggregateId },
      });
  }
  const videos = items.filter(isGalleryMediaItem).map((item) => ({
    ...item,
    folderItem: { kind: 'media' as const, id: item.entityId ?? item.id },
  }));
  return { projects, videos: startVideos(videos) };
}

/** The server owns the catalogue and creates the workspace in its active idle generation. */
export function connectedStart(connection: StartConnection): ReviewStartSource {
  const read = async () => {
    const { nextItems } = (await connection.read({ kind: 'library' })) as {
      nextItems: GalleryItem[];
    };
    return nextItems;
  };
  const list = async () => {
    const [items, saved] = await Promise.all([
      read(),
      connection
        .read({ kind: 'views' })
        .then((result) =>
          result && typeof result === 'object' && 'views' in result
            ? parsePortableGallerySavedViews(result.views)
            : []
        )
        .catch(() => []),
    ]);
    const catalog = startCatalog(items);
    catalog.views = saved;
    return catalog;
  };
  function guard(signal: AbortSignal, generation = connection.idleGeneration()) {
    return () => {
      signal.throwIfAborted();
      if (!generation || generation !== connection.idleGeneration()) throw Error('stale');
    };
  }
  async function checkedVideo(id: string, check: () => void, selection?: StartVideo) {
    check();
    const { videos } = startCatalog(await read());
    check();
    return requireStartVideo(videos, id, selection);
  }
  async function create(video: StartVideo, operation: StartOperation) {
    operation.opening();
    await connection.create(video.id);
  }
  return {
    list,
    subscribe(refresh) {
      window.addEventListener('sniptale-library-changed', refresh);
      return () => window.removeEventListener('sniptale-library-changed', refresh);
    },
    async thumbnail(id, signal) {
      signal.throwIfAborted();
      const entry = (await connection.read({ kind: 'thumbnail', id })) as { url: string } | null;
      return entry ? dataUrlToBlob(entry.url, signal) : undefined;
    },
    open: (id) => connection.navigate(id),
    async create(video, operation) {
      const current = await checkedVideo(video.id, guard(operation.signal), video);
      await create(current, operation);
    },
    async importVideo(file, signal, asCopy) {
      const type = resolveMediaImportMimeType(file);
      if (!type?.startsWith('video/')) throw Error('video-required');
      assertSafeProjectAssetStorageInput(file, type);
      const generation = connection.idleGeneration();
      const check = guard(signal, generation);
      const items = await read();
      check();
      if (
        !asCopy &&
        hasPotentialMediaFileConflicts([file], items) &&
        (await connection.libraryFile(file, 'inspect', signal))
      )
        return 'duplicate';
      check();
      const recordingId = await connection.libraryFile(file, 'import', signal);
      if (typeof recordingId !== 'string' || !recordingId) throw Error('video-required');
      check();
      const id = createRecordingMediaId(recordingId);
      let saved: StartVideo | undefined;
      return async (operation: StartOperation) => {
        saved = await checkedVideo(id, guard(operation.signal, generation), saved);
        await create(saved, operation);
      };
    },
  };
}
