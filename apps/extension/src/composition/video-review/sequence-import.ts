import { createRecordingMediaId } from '../../features/media-hub/media-id';
import {
  blobsHaveSameContent,
  matchesMediaFile,
} from '../../features/media-hub/media-file-conflicts';
import { requireMediaImportMimeType } from '../../features/media-hub/media-import-profile';
import { importLocalMediaFile } from '../../workflows/media-hub/import-file';
import { getMediaAssetBlob, listMediaLibrary } from '../persistence/media-library';
async function localDuplicate(file: File, signal: AbortSignal) {
  const matches = matchesMediaFile(file);
  for (const item of await listMediaLibrary()) {
    signal.throwIfAborted();
    if (!matches(item)) continue;
    const blob = await getMediaAssetBlob(item.id);
    if (blob && (await blobsHaveSameContent(file, blob))) return true;
  }
  return false;
}

/** Import a compatible original without inserting or replacing a clip. */
export async function importSequenceVideo(file: File, copy: boolean, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!requireMediaImportMimeType(file).startsWith('video/')) throw Error('video-required');
  if (!copy && (await localDuplicate(file, signal))) return 'duplicate';
  signal.throwIfAborted();
  const recording = await importLocalMediaFile(file, signal);
  if (!recording) throw Error('video-required');
  return createRecordingMediaId(recording);
}
