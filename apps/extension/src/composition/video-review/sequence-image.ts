import { createRecordingMediaId, createStillRecordingId } from '../../features/media-hub/media-id';
import { saveRecordingsBatchSafely } from '../../workflows/media-hub/store';
import { prepareBackgroundImage } from '../../workflows/background-images/intake';
import { readLibraryBackground } from '../background-resources/acquisition';
import { getMediaLibraryEntry } from '../persistence/media-library';

export type StillInput = { file: File } | { libraryId: string };

/** Freeze the admitted pixels once. The result clock, never the decoder, owns the clip length. */
export async function importSequenceImage(
  input: StillInput,
  signal: AbortSignal,
  assertCurrent?: () => void
) {
  signal.throwIfAborted();
  let image: File;
  if ('libraryId' in input) {
    const entry = await getMediaLibraryEntry(input.libraryId);
    if (!entry || entry.savedIndependently === false) throw Error('unavailable');
    image = (await readLibraryBackground(input.libraryId, signal)).file;
  } else image = await prepareBackgroundImage(input.file, signal);
  const { BufferTarget, CanvasSource, Output, WebMOutputFormat, QUALITY_VERY_HIGH } =
    await import('mediabunny');
  const bitmap = await createImageBitmap(image);
  try {
    signal.throwIfAborted();
    const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(2, Math.round((bitmap.width * scale) / 2) * 2);
    const height = Math.max(2, Math.round((bitmap.height * scale) / 2) * 2);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw Error('image-unavailable');
    context.drawImage(bitmap, 0, 0, width, height);
    const target = new BufferTarget();
    const output = new Output({ format: new WebMOutputFormat(), target });
    const video = new CanvasSource(canvas, {
      codec: 'vp9',
      quality: QUALITY_VERY_HIGH,
      alpha: 'keep',
    });
    output.addVideoTrack(video, { frameRate: 30 });
    try {
      await output.start();
      for (let index = 0; index < 2; index++) {
        signal.throwIfAborted();
        await video.add(index / 30, 1 / 30, { keyFrame: true });
      }
      video.close();
      await output.finalize();
    } catch (error) {
      await output.cancel().catch(() => undefined);
      throw error;
    }
    if (!target.buffer) throw Error('image-unavailable');
    signal.throwIfAborted();
    const id = createStillRecordingId();
    assertCurrent?.();
    await saveRecordingsBatchSafely([
      {
        id,
        filename: image.name + '.webm',
        storageClass: 'temporary',
        blob: new Blob([target.buffer], { type: 'video/webm' }),
        mimeType: 'video/webm',
        mediaMetadata: { kind: 'video', width, height, duration: 2 / 30 },
      },
    ]);
    return createRecordingMediaId(id);
  } finally {
    bitmap.close();
  }
}
