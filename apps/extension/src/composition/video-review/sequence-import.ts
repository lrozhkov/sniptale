import {
  createProjectAssetMediaId,
  createRecordingMediaId,
} from '../../features/media-hub/media-id';
import {
  blobsHaveSameContent,
  matchesMediaFile,
} from '../../features/media-hub/media-file-conflicts';
import { requireMediaImportMimeType } from '../../features/media-hub/media-import-profile';
import { importLocalMediaFile } from '../../workflows/media-hub/import-file';
import { inspectReviewAudio } from '../../workflows/video-review/audio-import';
import {
  getMediaAssetBlob,
  getMediaLibraryEntry,
  listMediaLibrary,
} from '../persistence/media-library';
import { sequenceLibraryEntry } from './review-resources';

type LocalMediaDuplicate = {
  id: string;
  filename: string;
  duration?: number | null | undefined;
};

type SequenceImportResult =
  | {
      kind: 'duplicate';
      existingId: string;
      existingFilename: string;
      duration?: number | null | undefined;
    }
  | { kind: 'imported'; mediaId: string; duration?: number | undefined };

/** Find an existing library item with identical filename, size, and byte content. */
async function findLocalMediaDuplicate(
  file: File,
  signal: AbortSignal,
  checkVideo?: () => void
): Promise<LocalMediaDuplicate | null> {
  const matches = matchesMediaFile(file);
  for (const item of await listMediaLibrary()) {
    signal.throwIfAborted();
    if (!matches(item) || (checkVideo && !sequenceLibraryEntry(item))) continue;
    checkVideo?.();
    const blob = await getMediaAssetBlob(item.id);
    if (!blob || !(await blobsHaveSameContent(file, blob))) continue;
    if (checkVideo) {
      checkVideo();
      const current = await getMediaLibraryEntry(item.id);
      if (
        !current ||
        !sequenceLibraryEntry(current) ||
        current.createdAt !== item.createdAt ||
        current.updatedAt !== item.updatedAt ||
        !matches(current)
      )
        throw Error('missing-media');
    }
    return { id: item.id, filename: item.filename, duration: item.duration ?? null };
  }
  return null;
}

/** Import a compatible video original, returning the existing duplicate ID when matched. */
export async function importSequenceVideoDetailed(
  file: File,
  copy: boolean,
  signal: AbortSignal,
  attemptId?: string,
  assertCurrent?: () => void
): Promise<SequenceImportResult> {
  signal.throwIfAborted();
  if (!requireMediaImportMimeType(file).startsWith('video/')) throw Error('video-required');
  if (!copy) {
    const duplicate = await findLocalMediaDuplicate(file, signal, assertCurrent);
    if (duplicate) {
      assertCurrent?.();
      return {
        kind: 'duplicate',
        existingId: duplicate.id,
        existingFilename: duplicate.filename,
        duration: duplicate.duration ?? null,
      };
    }
  }
  signal.throwIfAborted();
  const options = attemptId ? { attemptId } : undefined;
  const recording = await importLocalMediaFile(
    file,
    signal,
    assertCurrent ? { ...options, assertCurrent } : options
  );
  if (!recording) throw Error('video-required');
  return { kind: 'imported', mediaId: createRecordingMediaId(recording) };
}

/** Import a compatible audio original as a saved project asset for timeline clip creation. */
export async function importSequenceAudio(
  file: File,
  copy: boolean,
  signal: AbortSignal,
  attemptId?: string
): Promise<SequenceImportResult> {
  signal.throwIfAborted();
  if (!requireMediaImportMimeType(file).startsWith('audio/')) throw Error('audio-required');
  const duration = await inspectReviewAudio(file, signal);
  signal.throwIfAborted();
  if (!copy) {
    const duplicate = await findLocalMediaDuplicate(file, signal);
    if (duplicate) {
      return {
        kind: 'duplicate',
        existingId: duplicate.id,
        existingFilename: duplicate.filename,
        duration: duplicate.duration ?? duration,
      };
    }
  }
  signal.throwIfAborted();
  const assetId = await importLocalMediaFile(file, signal, attemptId ? { attemptId } : undefined);
  if (!assetId) throw Error('audio-required');
  return { kind: 'imported', mediaId: createProjectAssetMediaId(assetId), duration };
}

/** Import a compatible original without inserting or replacing a clip. */
export async function importSequenceVideo(file: File, copy: boolean, signal: AbortSignal) {
  const result = await importSequenceVideoDetailed(file, copy, signal);
  return result.kind === 'duplicate' ? 'duplicate' : result.mediaId;
}
