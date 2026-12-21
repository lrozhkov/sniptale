import type { ReviewSequence } from './model';
import { createSequence } from './clips';

export function sequenceFixture(duration = 12): ReviewSequence {
  return createSequence(
    {
      id: 'A',
      assetId: 'bytes-A',
      mediaId: 'media-A',
      duration,
      width: 1920,
      height: 1080,
      hasAudio: true,
      mimeType: 'video/webm',
      size: 100,
    },
    { trackId: 'screen', clipId: 'a1', occurrenceId: 'first' }
  );
}
