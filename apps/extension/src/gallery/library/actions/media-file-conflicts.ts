import {
  blobsHaveSameContent,
  matchesMediaFile,
} from '../../../features/media-hub/media-file-conflicts';
import { getMediaAssetBlob } from '../../../composition/persistence/media-library/index.library.ts';
import { isGalleryMediaItem, type GalleryItem } from '../items';
import { resolveMediaImportMimeType } from '../../../features/media-hub/media-import-profile';
import type { MediaFileImportConflict } from '../import-types';

function findPotentialCandidates(file: File, items: GalleryItem[]) {
  const matches = matchesMediaFile(file);
  return items.filter((item) => isGalleryMediaItem(item) && matches(item));
}

export function hasPotentialMediaFileConflicts(files: File[], items: GalleryItem[]): boolean {
  return files.some((file) => findPotentialCandidates(file, items).length > 0);
}

export async function inspectMediaFileConflicts(files: File[], items: GalleryItem[]) {
  const conflicts: MediaFileImportConflict[] = [];
  const conflictingIndexes = new Set<number>();

  for (const [index, file] of files.entries()) {
    if (!resolveMediaImportMimeType(file)) continue;
    const candidates = findPotentialCandidates(file, items);
    const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
      | { libraryFile(file: File, action: 'inspect', signal: AbortSignal): Promise<boolean> }
      | undefined;
    if (connection) {
      if (
        candidates.length &&
        (await connection.libraryFile(file, 'inspect', new AbortController().signal))
      ) {
        conflicts.push({ filename: file.name, size: file.size });
        conflictingIndexes.add(index);
      }
      continue;
    }
    for (const candidate of candidates) {
      const existingBlob = await getMediaAssetBlob(candidate.entityId ?? candidate.id);
      if (existingBlob && (await blobsHaveSameContent(file, existingBlob))) {
        conflicts.push({ filename: file.name, size: file.size });
        conflictingIndexes.add(index);
        break;
      }
    }
  }

  return { conflicts, conflictingIndexes };
}
