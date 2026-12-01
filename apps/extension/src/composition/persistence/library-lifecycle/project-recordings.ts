import { createRecordingMediaId } from '../../../features/media-hub/media-id';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import { promoteLibraryLifecycle } from './contracts';

type MutableStore = {
  get(key: string): Promise<unknown>;
  put(value: unknown): Promise<unknown>;
};

export async function promoteLinkedRecordingLifecycles(args: {
  mediaStore: MutableStore;
  now: number;
  recordingIds: ReadonlySet<string>;
  recordingStore: MutableStore;
}): Promise<void> {
  for (const recordingId of args.recordingIds) {
    const recording = parseRecordingEntry(await args.recordingStore.get(recordingId));
    if (!recording) continue;
    if (recording.lifecycle?.storageClass === 'temporary') {
      await args.recordingStore.put({
        ...recording,
        lifecycle: promoteLibraryLifecycle(recording.lifecycle, args.now),
      });
    }

    const media = parseMediaLibraryEntry(
      await args.mediaStore.get(createRecordingMediaId(recordingId))
    );
    if (
      media?.source.kind === 'recording' &&
      media.source.recordingId === recordingId &&
      media.lifecycle?.storageClass === 'temporary'
    ) {
      await args.mediaStore.put({
        ...media,
        savedIndependently: media.savedIndependently ?? false,
        lifecycle: promoteLibraryLifecycle(media.lifecycle, args.now),
      });
    }
  }
}
